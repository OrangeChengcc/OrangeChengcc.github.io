#!/bin/bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SOURCE_FILE="${MAGPIE_HEAT_FILE:-$HOME/.cache/magpie/heat-v1.json}"
TARGET_REL="static/data/magpie/heat.json"
TARGET_FILE="$REPO_ROOT/$TARGET_REL"
BRANCH="${MAGPIE_SYNC_BRANCH:-main}"
DRY_RUN=0

if [[ "${1:-}" == "--dry-run" ]]; then
    DRY_RUN=1
fi

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

skip() {
    log "SKIP: $*"
    exit 0
}

fail() {
    log "ERROR: $*"
    exit 1
}

[[ -r "$SOURCE_FILE" ]] || fail "Magpie heat data not found: $SOURCE_FILE"
command -v jq >/dev/null 2>&1 || fail "jq is not installed"
command -v git >/dev/null 2>&1 || fail "git is not installed"

mkdir -p "$(dirname "$TARGET_FILE")"
TMP_FILE="$(mktemp "${TMPDIR:-/tmp}/magpie-heat.XXXXXX")"
trap 'rm -f "$TMP_FILE"' EXIT

jq '{
    since,
    cut,
    days: [
        .days[]
        | {
            date,
            calls,
            tokens,
            cost
        } + (if has("unpriced") then {unpriced} else {} end)
    ]
}' "$SOURCE_FILE" > "$TMP_FILE" || fail "could not read or transform $SOURCE_FILE"

jq -e '
    . as $root
    | type == "object"
    and ((.since | type) == "string")
    and (.since | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}"))
    and ((.cut | type) == "string")
    and (.cut | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}"))
    and ((.days | type) == "array")
    and all($root.days[];
        type == "object"
        and ((.date | type) == "string")
        and (.date | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$"))
        and (.date < ($root.cut[0:10]))
        and ((.calls | type) == "number")
        and ((.tokens | type) == "number")
        and ((.cost | type) == "number")
        and ((has("unpriced") | not) or ((.unpriced | type) == "number"))
    )
' "$TMP_FILE" >/dev/null || fail "Magpie heat data schema is not supported"

target_matches_head() {
    git -C "$REPO_ROOT" ls-files --error-unmatch -- "$TARGET_REL" >/dev/null 2>&1 &&
        git -C "$REPO_ROOT" diff --quiet -- "$TARGET_REL" &&
        git -C "$REPO_ROOT" diff --cached --quiet -- "$TARGET_REL"
}

if [[ -f "$TARGET_FILE" ]] && cmp -s "$TMP_FILE" "$TARGET_FILE" && target_matches_head; then
    log "No changes in Magpie usage data"
    exit 0
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
    log "Dry run: $TARGET_REL would be updated"
    exit 0
fi

cd "$REPO_ROOT"
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail "$REPO_ROOT is not a git repository"

CURRENT_BRANCH="$(git symbolic-ref --short HEAD 2>/dev/null || true)"
[[ "$CURRENT_BRANCH" == "$BRANCH" ]] || skip "expected branch $BRANCH, found ${CURRENT_BRANCH:-detached HEAD}"

working_changes() {
    git status --porcelain --untracked-files=all -- . ":(exclude)$TARGET_REL"
}

[[ -z "$(working_changes)" ]] || skip "working tree has changes outside $TARGET_REL"

git_with_network() {
    if git "$@"; then
        return 0
    fi
    log "Git command failed; retrying without configured proxy"
    git -c http.proxy= -c https.proxy= "$@"
}

git_with_network fetch --quiet origin "$BRANCH" || fail "could not fetch origin/$BRANCH"

LOCAL_HEAD="$(git rev-parse HEAD)"
REMOTE_HEAD="$(git rev-parse "origin/$BRANCH")"

if [[ "$LOCAL_HEAD" != "$REMOTE_HEAD" ]]; then
    if git merge-base --is-ancestor "$LOCAL_HEAD" "$REMOTE_HEAD"; then
        [[ -z "$(working_changes)" ]] || skip "working tree is not clean enough to fast-forward"
        git merge --ff-only "$REMOTE_HEAD" >/dev/null || fail "could not fast-forward $BRANCH"
        LOCAL_HEAD="$REMOTE_HEAD"
        log "Fast-forwarded $BRANCH to origin/$BRANCH"
    else
        skip "$BRANCH is ahead of or diverged from origin/$BRANCH"
    fi
fi

install -m 644 "$TMP_FILE" "$TARGET_FILE"
git add -- "$TARGET_REL"

if git diff --cached --quiet -- "$TARGET_REL"; then
    log "No staged data changes"
    exit 0
fi

if ! git commit --quiet -m "chore: sync Magpie usage data" -- "$TARGET_REL"; then
    fail "git commit failed"
fi

if ! git_with_network push --quiet origin "$BRANCH"; then
    git reset --mixed "$REMOTE_HEAD" >/dev/null 2>&1 || true
    fail "git push failed"
fi

log "Synced $TARGET_REL and pushed to origin/$BRANCH"
