// The docs' navigation, written once for every page: the page list, the current page's sections, and the links to
// the previous and next page at the bottom. Plain script, so the pages also work opened from disk.
(() => {
  const groups = [
    [
      "Start",
      [
        ["index.html", "Introduction"],
        ["first_element.html", "1. Your first element"],
      ],
    ],
    [
      "Core concepts",
      [
        ["templates.html", "2. Templates"],
        ["views.html", "3. Views and ViewModels"],
        ["reactivity.html", "4. Reactivity"],
        ["services.html", "5. Services and the container"],
        ["lifecycle.html", "6. Lifecycle"],
      ],
    ],
    [
      "Going further",
      [
        ["composition.html", "7. Slots and shadow DOM"],
        ["gallery.html", "8. Gallery and stories"],
        ["testing.html", "9. Testing"],
        ["ssr.html", "10. Server-side rendering"],
        ["tooling.html", "11. Build, HMR and tooling"],
      ],
    ],
    [
      "Reference",
      [
        ["antipatterns.html", "Antipatterns"],
        ["reference.html", "API reference"],
        ["spec.html", "Spec index"],
      ],
    ],
  ];

  // The syntax the examples show, remembered across pages: template strings unless the reader chose JSX.
  const syntaxKey = "earkeep-syntax";
  const stored = (() => {
    try {
      return localStorage.getItem(syntaxKey);
    } catch {
      return null;
    }
  })();
  document.documentElement.dataset.syntax = stored === "jsx" ? "jsx" : "ts";

  // The page's file name, also at the extensionless address the site redirects each page to (/docs/tooling).
  const last = location.pathname.split("/").pop() || "index.html";
  const here = last.includes(".") ? last : `${last}.html`;

  // Links into the old one-page docs (index.html#lazy-elements) land on the page that now holds the section.
  if (here === "index.html" && location.hash) {
    const moved = {
      overview: "index.html",
      interaction: "index.html#files",
      api: "reference.html",
      overlays: "services.html",
      container: "services.html",
      injection: "services.html#injection",
      nested: "services.html#nested",
      view: "views.html",
      viewmodel: "views.html#interface",
      impl: "views.html#implementation",
      together: "views.html#together",
      factories: "views.html#per-element",
      "ui-elements": "first_element.html#ui-element",
      "tag-names": "first_element.html#tag-names",
      lifecycle: "lifecycle.html",
      "lifecycle-hooks": "lifecycle.html#start",
      templates: "templates.html",
      helpers: "templates.html#helpers",
      refs: "templates.html#refs",
      slots: "composition.html#slots",
      reactivity: "reactivity.html",
      performance: "tooling.html#performance",
      hmr: "tooling.html#hmr",
      gallery: "gallery.html",
      canvas: "gallery.html#canvas",
      annotations: "gallery.html#annotations",
      ssr: "ssr.html",
      "ssr-concurrency": "ssr.html#concurrency",
      "server-only": "ssr.html#server-only",
      "client-only": "ssr.html#client-only",
      "lazy-elements": "ssr.html#lazy-elements",
      testing: "testing.html",
    };
    const id = decodeURIComponent(location.hash.slice(1));
    const target = moved[id] ?? (id.startsWith("api-") ? `reference.html#${id}` : null);
    if (target && target !== "index.html" && !document.getElementById(id)) location.replace(target);
  }

  const pages = groups.flatMap(([, list]) => list);
  const nav = document.querySelector(".layout > nav");
  const main = document.querySelector("main");
  if (!nav || !main) return;

  const el = (tag, attrs = {}, text) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  nav.id = "docs-menu";
  nav.setAttribute("aria-label", "Docs");
  const tag = el("div", { class: "tag" });
  tag.append(el("code", {}, "@earkeep/framework"), " · 0.1");
  nav.append(tag);

  // The site's header, the same as the landing page's: wordmark, Docs, API and GitHub. On the site the wordmark leads to
  // the landing page above the docs; opened from disk there is none, so it leads to the introduction.
  const onSite = location.protocol.startsWith("http");
  const header = el("header", { class: "site-header" });
  header.innerHTML = `<div class="site-header-inner">
    <a class="site-mark" href="${onSite ? "../" : "index.html"}"><img class="glyph" src="icon.svg" alt="" width="32" height="32">Earkeep framework</a>
    <nav class="site-nav" aria-label="Site">
      <a${here === "reference.html" ? "" : ' class="here"'} href="index.html">Docs</a>
      <a${here === "reference.html" ? ' class="here"' : ""} href="reference.html">API</a>
      <a class="gh" href="https://github.com/earkeep/framework" aria-label="GitHub"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg><span>GitHub</span></a>
    </nav>
  </div>`;
  nav.parentElement.before(header);

  // On a phone the page list is a panel a bar under the header opens, so the text keeps the whole width.
  const root = document.documentElement;
  const where = el("span", { class: "where" }, (pages.find(([href]) => href === here) ?? ["", "Docs"])[1]);
  const toggle = el("button", { type: "button", "aria-expanded": "false", "aria-controls": "docs-menu" }, "Menu");
  const bar = el("div", { class: "docs-bar" });
  bar.append(toggle, where);
  nav.parentElement.before(bar);
  const setMenu = (open) => {
    if (open) root.style.setProperty("--bar-bottom", `${Math.max(0, Math.round(bar.getBoundingClientRect().bottom))}px`);
    root.dataset.menu = open ? "open" : "closed";
    toggle.setAttribute("aria-expanded", String(open));
  };
  setMenu(false);
  toggle.addEventListener("click", () => setMenu(root.dataset.menu !== "open"));
  nav.addEventListener("click", (e) => {
    if (e.target.closest?.("a")) setMenu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && root.dataset.menu === "open") {
      setMenu(false);
      toggle.focus();
    }
  });
  // Every example that has both syntaxes gets a tab strip in its header. A tab on any of them
  // switches all of them, on every page, and the choice is kept. Without scripts no strip is
  // made and the template strings show.
  const choices = [
    ["ts", "Template strings"],
    ["jsx", "JSX"],
  ];
  const strips = [];
  const setSyntax = (value, save) => {
    document.documentElement.dataset.syntax = value;
    if (save) {
      try {
        localStorage.setItem(syntaxKey, value);
      } catch {}
    }
    for (const strip of strips)
      for (const tab of strip.children) {
        const on = tab.dataset.syntax === value;
        tab.setAttribute("aria-selected", String(on));
        tab.tabIndex = on ? 0 : -1;
      }
  };
  main.querySelectorAll(".syntax").forEach((block, n) => {
    const panels = { ts: block.querySelector(":scope > pre.ts"), jsx: block.querySelector(":scope > pre.jsx") };
    if (!panels.ts || !panels.jsx) return;
    const strip = el("div", { class: "syntax-tabs", role: "tablist", "aria-label": "Syntax of this example" });
    const tabs = choices.map(([value, label]) => {
      const tab = el(
        "button",
        { type: "button", role: "tab", id: `syntax-${n}-${value}`, "aria-controls": `syntax-${n}-${value}-panel` },
        label,
      );
      tab.dataset.syntax = value;
      panels[value].setAttribute("role", "tabpanel");
      panels[value].id = `syntax-${n}-${value}-panel`;
      panels[value].tabIndex = 0;
      panels[value].setAttribute("aria-labelledby", tab.id);
      tab.addEventListener("click", () => setSyntax(value, true));
      tab.addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        const to =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : step === undefined
                ? -1
                : (tabs.indexOf(tab) + step + tabs.length) % tabs.length;
        if (to < 0) return;
        e.preventDefault();
        setSyntax(choices[to][0], true);
        tabs[to].focus();
      });
      return tab;
    });
    strip.append(...tabs);
    strips.push(strip);
    block.prepend(strip);
  });
  setSyntax(document.documentElement.dataset.syntax, false);

  // Rules fold into a one-line chip (the ID and the start of the text) that a button opens, so a page reads as prose
  // first and spec second. A link to a rule (#EL-2) opens it; without scripts every rule shows in full.
  const rules = [];
  for (const rule of main.querySelectorAll(".rule[id]")) {
    const idLink = [...rule.children].find((child) => child.matches("a.id"));
    if (!idLink) continue;
    const body = el("div", { class: "rule-body", id: `${rule.id}-body` });
    body.setAttribute("hidden", "until-found");
    body.addEventListener("beforematch", () => {
      showRule(rule, true);
      labelAll();
    });
    body.append(...[...rule.childNodes].filter((node) => node !== idLink));
    const peek = body.textContent.replace(/\s+/g, " ").trim().slice(0, 140);
    const button = el("button", { type: "button", class: "rule-toggle", "aria-expanded": "false", "aria-controls": body.id });
    button.append(
      el("span", { class: "rule-chev", "aria-hidden": "true" }),
      el("span", { class: "rule-id" }, rule.id),
      el("span", { class: "rule-peek" }, peek),
    );
    rule.replaceChildren(button, idLink, body);
    rule.dataset.open = "false";
    rules.push(rule);
  }
  const isOpen = (rule) => rule.dataset.open === "true";
  const showRule = (rule, open) => {
    rule.dataset.open = String(open);
    rule.querySelector(":scope > .rule-toggle").setAttribute("aria-expanded", String(open));
    const body = rule.querySelector(":scope > .rule-body");
    if (open) body.removeAttribute("hidden");
    else body.setAttribute("hidden", "until-found");
  };
  let allButton = null;
  const labelAll = () => {
    if (allButton) allButton.textContent = rules.every(isOpen) ? "Collapse all" : "Expand all";
  };
  for (const rule of rules)
    rule.querySelector(":scope > .rule-toggle").addEventListener("click", () => {
      showRule(rule, !isOpen(rule));
      labelAll();
    });
  const intro = main.querySelector(":scope > .lead") ?? main.querySelector("h1");
  if (rules.length && intro) {
    const barTag = el("div", { class: "rules-bar" });
    allButton = el("button", { type: "button" });
    barTag.append(el("span", {}, `${rules.length} spec ${rules.length === 1 ? "rule" : "rules"} on this page`), allButton);
    allButton.addEventListener("click", () => {
      const open = !rules.every(isOpen);
      for (const rule of rules) showRule(rule, open);
      labelAll();
    });
    intro.after(barTag);
    labelAll();
  }
  // Opens what a link points at: the rule itself, or the folded section a rule or heading sits in.
  const reveal = (id) => {
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    const rule = rules.find((r) => r.contains(target));
    let folded = false;
    if (rule && !isOpen(rule)) {
      showRule(rule, true);
      labelAll();
      folded = true;
    }
    for (let d = target.closest("details"); d; d = d.parentElement?.closest("details")) {
      if (!d.open) folded = true;
      d.open = true;
    }
    if (folded) target.scrollIntoView?.();
  };
  const hashId = () => decodeURIComponent(location.hash.slice(1));
  reveal(hashId());
  window.addEventListener("hashchange", () => reveal(hashId()));
  document.addEventListener("click", (e) => {
    const link = e.target.closest?.('a[href^="#"]');
    if (link) reveal(decodeURIComponent(link.getAttribute("href").slice(1)));
  });
  const links = el("div", { class: "links" });
  for (const [title, list] of groups) {
    links.append(el("div", { class: "group" }, title));
    for (const [href, label] of list) {
      const a = el("a", { href }, label);
      links.append(a);
      if (href !== here) continue;
      a.setAttribute("aria-current", "page");
      const sections = [...main.querySelectorAll("h2[id]")];
      if (!sections.length) continue;
      const toc = el("div", { class: "toc" });
      for (const h of sections) toc.append(el("a", { href: `#${h.id}` }, h.textContent));
      links.append(toc);
    }
  }
  // The project's pages, outside the docs and so outside the pager. On the site the docs sit under the landing
  // page; opened from disk there is no page above them.
  links.append(el("div", { class: "group" }, "Project"));
  if (location.protocol.startsWith("http")) links.append(el("a", { href: "../" }, "Home"));
  links.append(el("a", { href: "https://github.com/earkeep/framework" }, "GitHub"));
  nav.append(links);

  const at = pages.findIndex(([href]) => href === here);
  if (at < 0) return;
  const pager = el("div", { class: "pager" });
  const link = (page, cls, label) => {
    const a = el("a", { href: page[0], class: cls });
    a.append(el("span", {}, label), page[1]);
    pager.append(a);
  };
  if (at > 0) link(pages[at - 1], "prev", "Previous");
  if (at < pages.length - 1) link(pages[at + 1], "next", "Next");
  main.append(pager);
})();
