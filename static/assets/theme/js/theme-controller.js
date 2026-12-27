(function () {
    "use strict";

    var root = document.documentElement;
    var storageKey = root.dataset.themeStorageKey || "orangecc-theme";
    var systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    var toggles = document.querySelectorAll("[data-theme-toggle]");

    function isTheme(value) {
        return value === "light" || value === "dark";
    }

    function getStoredTheme() {
        try {
            var value = window.localStorage.getItem(storageKey);
            return isTheme(value) ? value : null;
        } catch (error) {
            return null;
        }
    }

    function getSystemTheme() {
        return systemTheme.matches ? "dark" : "light";
    }

    function updateMeta(theme) {
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) {
            meta.setAttribute("content", theme === "dark" ? "#0b0c0e" : "#f8f9fa");
        }
    }

    function updateControls(theme) {
        var isDark = theme === "dark";
        var label = isDark ? "Switch to light mode" : "Switch to dark mode";

        toggles.forEach(function (button) {
            button.setAttribute("aria-label", label);
            button.setAttribute("aria-pressed", String(isDark));
            button.setAttribute("title", label);
        });
    }

    function applyTheme(theme, persist) {
        var changed = root.dataset.theme !== theme;

        root.dataset.theme = theme;
        updateMeta(theme);
        updateControls(theme);

        if (persist) {
            try {
                window.localStorage.setItem(storageKey, theme);
            } catch (error) {
            }
        }

        if (changed) {
            document.dispatchEvent(new CustomEvent("themechange", {
                detail: { theme: theme }
            }));
        }
    }

    toggles.forEach(function (button) {
        button.addEventListener("click", function () {
            var nextTheme = root.dataset.theme === "dark" ? "light" : "dark";
            applyTheme(nextTheme, true);
        });
    });

    systemTheme.addEventListener("change", function () {
        if (!getStoredTheme()) {
            applyTheme(getSystemTheme(), false);
        }
    });

    window.addEventListener("storage", function (event) {
        if (event.key !== storageKey) {
            return;
        }

        if (isTheme(event.newValue)) {
            applyTheme(event.newValue, false);
            return;
        }

        if (event.newValue === null) {
            applyTheme(getSystemTheme(), false);
        }
    });

    applyTheme(root.dataset.theme === "dark" ? "dark" : "light", false);
})();
