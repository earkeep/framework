// The landing page's two scripts: the strip of tabs over the examples, and the button that copies the agent prompt.
// Without scripts every example shows one under the other, and the prompt can be selected by hand.
(() => {
  const tabbed = document.querySelector(".tabbed");
  if (tabbed) {
    const panels = [...tabbed.querySelectorAll(":scope > figure[data-tab]")];
    const strip = document.createElement("div");
    strip.className = "tab-strip";
    strip.setAttribute("role", "tablist");
    strip.setAttribute("aria-label", "Examples");
    const select = (at, focus) => {
      panels.forEach((panel, i) => {
        panel.hidden = i !== at;
        const tab = strip.children[i];
        tab.setAttribute("aria-selected", String(i === at));
        tab.tabIndex = i === at ? 0 : -1;
        if (i === at && focus) tab.focus();
      });
    };
    panels.forEach((panel, i) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.id = `example-tab-${i}`;
      tab.setAttribute("aria-controls", `example-panel-${i}`);
      tab.textContent = panel.dataset.tab;
      panel.id = `example-panel-${i}`;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      tab.addEventListener("click", () => select(i, false));
      tab.addEventListener("keydown", (e) => {
        const to =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? panels.length - 1
              : e.key === "ArrowRight"
                ? (i + 1) % panels.length
                : e.key === "ArrowLeft"
                  ? (i - 1 + panels.length) % panels.length
                  : -1;
        if (to < 0) return;
        e.preventDefault();
        select(to, true);
      });
      strip.append(tab);
    });
    tabbed.prepend(strip);
    select(0, false);
  }

  for (const button of document.querySelectorAll("[data-copy]")) {
    const source = document.getElementById(button.dataset.copy);
    if (!source) continue;
    const label = button.textContent;
    button.addEventListener("click", async () => {
      const text = source.textContent;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Not a secure context, or no permission: select the text so the reader can copy it.
        const range = document.createRange();
        range.selectNodeContents(source);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        button.textContent = "Press copy now";
        setTimeout(() => (button.textContent = label), 2000);
        return;
      }
      button.textContent = "Copied";
      button.classList.add("done");
      setTimeout(() => {
        button.textContent = label;
        button.classList.remove("done");
      }, 2000);
    });
  }
})();
