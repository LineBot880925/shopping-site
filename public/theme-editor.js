(function () {
  const panel = document.getElementById("theme-designer");
  const openBtn = document.getElementById("design-open");
  const closeBtn = document.getElementById("design-close");
  const saveBtn = document.getElementById("theme-save");
  const resetBtn = document.getElementById("theme-reset");
  if (!panel || !openBtn || !closeBtn || !saveBtn || !resetBtn) {
    return;
  }

  const root = document.documentElement;
  const inputs = Array.from(panel.querySelectorAll("[data-var]"));
  const storageKey = "orange-shop-theme-v1";

  function applyVar(variableName, value, unit) {
    root.style.setProperty(variableName, unit ? `${value}${unit}` : value);
  }

  function openPanel() {
    panel.classList.add("show");
    panel.setAttribute("aria-hidden", "false");
  }

  function closePanel() {
    panel.classList.remove("show");
    panel.setAttribute("aria-hidden", "true");
  }

  function collectThemeValues() {
    const values = {};
    for (const input of inputs) {
      values[input.dataset.var] = input.value;
    }
    return values;
  }

  function applyThemeValues(values) {
    for (const input of inputs) {
      const variableName = input.dataset.var;
      const unit = input.dataset.unit || "";
      if (Object.prototype.hasOwnProperty.call(values, variableName)) {
        input.value = values[variableName];
      }
      applyVar(variableName, input.value, unit);
    }
  }

  function resetTheme() {
    const defaults = {};
    for (const input of inputs) {
      const variableName = input.dataset.var;
      const defaultValue = input.dataset.default;
      if (defaultValue !== undefined) {
        defaults[variableName] = defaultValue;
      }
    }
    localStorage.removeItem(storageKey);
    applyThemeValues(defaults);
  }

  const stored = localStorage.getItem(storageKey);
  if (stored) {
    try {
      applyThemeValues(JSON.parse(stored));
    } catch (_error) {
      localStorage.removeItem(storageKey);
    }
  } else {
    resetTheme();
  }

  for (const input of inputs) {
    input.addEventListener("input", () => {
      applyVar(input.dataset.var, input.value, input.dataset.unit || "");
    });
  }

  saveBtn.addEventListener("click", () => {
    localStorage.setItem(storageKey, JSON.stringify(collectThemeValues()));
    closePanel();
  });

  resetBtn.addEventListener("click", () => {
    resetTheme();
  });

  openBtn.addEventListener("click", openPanel);
  closeBtn.addEventListener("click", closePanel);
  panel.addEventListener("click", (event) => {
    if (event.target === panel) {
      closePanel();
    }
  });
})();
