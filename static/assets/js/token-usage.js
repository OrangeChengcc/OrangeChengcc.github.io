(function () {
    "use strict";

    var WEEKS = 53;
    var DAYS = 7;
    var DAY_MS = 24 * 60 * 60 * 1000;
    var MONTH_FORMATTER = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
    var DAY_FORMATTER = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

    function pad(value) {
        return String(value).padStart(2, "0");
    }

    function parseDate(value) {
        var parts = String(value).slice(0, 10).split("-").map(Number);
        return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    }

    function dateKey(date) {
        return date.getUTCFullYear() + "-" + pad(date.getUTCMonth() + 1) + "-" + pad(date.getUTCDate());
    }

    function addDays(date, amount) {
        return new Date(date.getTime() + amount * DAY_MS);
    }

    function startOfMonday(date) {
        var offset = (date.getUTCDay() + 6) % 7;
        return addDays(date, -offset);
    }

    function trimZeros(value) {
        return value.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
    }

    function formatCount(value) {
        return Math.round(value).toLocaleString("en-US");
    }

    function formatCompact(value) {
        if (!value) {
            return "0";
        }
        var units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
        for (var index = 0; index < units.length; index += 1) {
            var size = units[index][0];
            if (Math.abs(value) >= size) {
                var scaled = value / size;
                var digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
                return trimZeros(scaled.toFixed(digits)) + units[index][1];
            }
        }
        return formatCount(value);
    }

    function formatCost(value) {
        var absolute = Math.abs(value);
        if (absolute === 0) {
            return "0.00";
        }
        if (absolute < 0.01) {
            return value.toFixed(4);
        }
        return value.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    var METRICS = {
        tokens: {
            label: "tokens",
            value: function (day) { return Number(day.tokens) || 0; }
        },
        calls: {
            label: "requests",
            value: function (day) { return Number(day.calls) || 0; }
        },
        cost: {
            label: "cost",
            value: function (day) { return Number(day.cost) || 0; }
        }
    };

    function quantileThresholds(values) {
        var sorted = values.filter(function (value) { return value > 0; }).sort(function (a, b) { return a - b; });
        if (!sorted.length) {
            return [0, 0, 0];
        }
        return [0.25, 0.5, 0.75].map(function (quantile) {
            return sorted[Math.min(sorted.length - 1, Math.floor(quantile * sorted.length))];
        });
    }

    function levelFor(value, thresholds) {
        if (!value || value <= 0) {
            return 0;
        }
        var level = 1;
        thresholds.forEach(function (threshold) {
            if (value > threshold) {
                level += 1;
            }
        });
        return Math.min(4, level);
    }

    var card = document.querySelector("[data-token-usage]");
    if (!card) {
        return;
    }

    var source = card.getAttribute("data-token-usage-src");
    var grid = card.querySelector("[data-token-usage-grid]");
    var months = card.querySelector("[data-token-usage-months]");
    var rangeLabel = card.querySelector("[data-token-usage-range]");
    var note = card.querySelector("[data-token-usage-note]");
    var scrollElement = card.querySelector("[data-token-usage-scroll]");
    var scrollNote = card.querySelector("[data-token-usage-scroll-note]");
    var tooltip = card.querySelector("[data-token-usage-tooltip]");
    var metricButtons = Array.prototype.slice.call(card.querySelectorAll("[data-token-usage-metric]"));
    var model = null;
    var activeMetric = "tokens";
    var hoveredCell = null;

    function appendTooltipRow(label, value) {
        var row = document.createElement("div");
        row.className = "token-usage-tooltip-row";
        var labelElement = document.createElement("span");
        labelElement.className = "token-usage-tooltip-label";
        labelElement.textContent = label;
        var valueElement = document.createElement("span");
        valueElement.textContent = value;
        row.appendChild(labelElement);
        row.appendChild(valueElement);
        tooltip.appendChild(row);
    }

    function updateTooltip(cell) {
        if (!cell || cell.pending) {
            hideTooltip();
            return;
        }
        var day = cell.item || { calls: 0, tokens: 0, cost: 0 };
        tooltip.replaceChildren();
        var title = document.createElement("strong");
        title.textContent = DAY_FORMATTER.format(cell.date);
        tooltip.appendChild(title);
        appendTooltipRow("Tokens", formatCompact(Number(day.tokens) || 0));
        appendTooltipRow("Requests", formatCount(Number(day.calls) || 0));
        var cost = formatCost(Number(day.cost) || 0);
        if (Number(day.unpriced) > 0) {
            cost += " · " + formatCount(Number(day.unpriced)) + " unpriced";
        }
        appendTooltipRow("Cost", cost);
        tooltip.hidden = false;
    }

    function positionTooltip(clientX, clientY) {
        var margin = 10;
        var rect = tooltip.getBoundingClientRect();
        var left = clientX + 12;
        var top = clientY - rect.height - 12;
        if (left + rect.width > window.innerWidth - margin) {
            left = clientX - rect.width - 12;
        }
        if (left < margin) {
            left = margin;
        }
        if (top < margin) {
            top = clientY + 12;
        }
        if (top + rect.height > window.innerHeight - margin) {
            top = window.innerHeight - rect.height - margin;
        }
        tooltip.style.left = left + "px";
        tooltip.style.top = top + "px";
    }

    function hideTooltip() {
        if (hoveredCell) {
            hoveredCell.element.classList.remove("is-active");
        }
        hoveredCell = null;
        tooltip.hidden = true;
    }

    function showCell(cell, clientX, clientY) {
        if (!cell || cell.pending) {
            hideTooltip();
            return;
        }
        if (hoveredCell && hoveredCell !== cell) {
            hoveredCell.element.classList.remove("is-active");
        }
        hoveredCell = cell;
        cell.element.classList.add("is-active");
        updateTooltip(cell);
        positionTooltip(clientX, clientY);
    }

    function applyMetric(metricKey) {
        var metric = METRICS[metricKey];
        if (!metric || !model) {
            return;
        }
        activeMetric = metricKey;
        var values = model.cells
            .filter(function (cell) { return !cell.pending && cell.item; })
            .map(function (cell) { return metric.value(cell.item); });
        var thresholds = quantileThresholds(values);
        model.cells.forEach(function (cell) {
            var value = cell.pending || !cell.item ? 0 : metric.value(cell.item);
            cell.element.setAttribute("data-level", String(levelFor(value, thresholds)));
        });
        grid.setAttribute("aria-label", "Daily " + metric.label + " usage heatmap for the last 53 weeks");
        metricButtons.forEach(function (button) {
            var selected = button.getAttribute("data-token-usage-metric") === metricKey;
            button.classList.toggle("is-active", selected);
            button.setAttribute("aria-pressed", selected ? "true" : "false");
        });
        if (hoveredCell) {
            updateTooltip(hoveredCell);
        }
    }

    function updateScrollAffordance() {
        var scrollable = scrollElement.scrollWidth > scrollElement.clientWidth + 1;
        scrollNote.hidden = !scrollable;
        if (scrollable) {
            scrollElement.tabIndex = 0;
            scrollElement.setAttribute("aria-label", "Scroll horizontally to view earlier weeks");
        } else {
            scrollElement.removeAttribute("tabindex");
            scrollElement.removeAttribute("aria-label");
        }
        return scrollable;
    }

    function lastCompleteDayBeforeCut(cutValue) {
        return addDays(parseDate(cutValue), -1);
    }

    function renderData(data) {
        if (!data || !Array.isArray(data.days) || !data.since || !data.cut) {
            throw new Error("Invalid Magpie usage data");
        }
        var start = startOfMonday(parseDate(data.since));
        var lastComplete = lastCompleteDayBeforeCut(data.cut);
        var byDate = new Map();
        data.days.forEach(function (day) {
            if (day && typeof day.date === "string") {
                byDate.set(day.date, day);
            }
        });

        grid.replaceChildren();
        months.replaceChildren();
        var cells = [];

        var previousMonth = start.getUTCFullYear() * 12 + start.getUTCMonth();
        for (var column = 0; column < WEEKS; column += 1) {
            var monday = addDays(start, column * DAYS);
            var monthKey = monday.getUTCFullYear() * 12 + monday.getUTCMonth();
            if (monthKey !== previousMonth) {
                var month = document.createElement("span");
                month.className = "token-usage-month";
                month.style.gridColumn = String(column + 1);
                month.textContent = MONTH_FORMATTER.format(monday);
                months.appendChild(month);
                previousMonth = monthKey;
            }
        }

        for (var week = 0; week < WEEKS; week += 1) {
            for (var weekday = 0; weekday < DAYS; weekday += 1) {
                var cellDate = addDays(start, week * DAYS + weekday);
                var key = dateKey(cellDate);
                var item = byDate.get(key) || null;
                var pending = cellDate.getTime() > lastComplete.getTime();
                var element = document.createElement("div");
                element.className = "token-usage-cell";
                element.setAttribute("data-token-usage-cell", "");
                element.setAttribute("data-level", "0");
                element.setAttribute("data-index", String(cells.length));
                if (pending) {
                    element.classList.add("is-pending");
                }
                cells.push({ element: element, date: cellDate, item: item, pending: pending });
                grid.appendChild(element);
            }
        }

        model = { cells: cells, lastComplete: lastComplete };
        rangeLabel.textContent = "Last 53 weeks · through " + DAY_FORMATTER.format(lastComplete);
        note.textContent = "";
        applyMetric(activeMetric);
        grid.removeAttribute("aria-busy");
        window.requestAnimationFrame(function () {
            if (updateScrollAffordance()) {
                scrollElement.scrollLeft = scrollElement.scrollWidth;
            }
        });
    }

    metricButtons.forEach(function (button) {
        button.addEventListener("click", function () {
            applyMetric(button.getAttribute("data-token-usage-metric"));
        });
    });

    grid.addEventListener("pointerover", function (event) {
        var element = event.target.closest("[data-token-usage-cell]");
        if (!element || !model) {
            return;
        }
        showCell(model.cells[Number(element.getAttribute("data-index"))], event.clientX, event.clientY);
    });

    grid.addEventListener("pointermove", function (event) {
        if (hoveredCell) {
            positionTooltip(event.clientX, event.clientY);
        }
    });

    grid.addEventListener("pointerleave", function (event) {
        if (event.pointerType !== "touch") {
            hideTooltip();
        }
    });

    grid.addEventListener("pointerdown", function (event) {
        var element = event.target.closest("[data-token-usage-cell]");
        if (!element || !model) {
            return;
        }
        showCell(model.cells[Number(element.getAttribute("data-index"))], event.clientX, event.clientY);
    });

    document.addEventListener("pointerdown", function (event) {
        if (!grid.contains(event.target)) {
            hideTooltip();
        }
    });

    scrollElement.addEventListener("scroll", hideTooltip, { passive: true });
    window.addEventListener("resize", hideTooltip);

    if (!source) {
        note.textContent = "Usage data source is not configured.";
        return;
    }

    grid.setAttribute("aria-busy", "true");
    fetch(source, { cache: "no-cache" })
        .then(function (response) {
            if (!response.ok) {
                throw new Error("Could not load usage data");
            }
            return response.json();
        })
        .then(renderData)
        .catch(function () {
            note.textContent = "Usage data is temporarily unavailable.";
            grid.removeAttribute("aria-busy");
        });
}());
