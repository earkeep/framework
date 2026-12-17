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
  const nav = document.querySelector("nav");
  const main = document.querySelector("main");
  if (!nav || !main) return;

  const el = (tag, attrs = {}, text) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  nav.append(el("a", { class: "brand", href: "index.html" }, "Earkeep framework"));
  const tag = el("div", { class: "tag" });
  tag.append(el("code", {}, "@earkeep/framework"), " · draft 0.8");
  nav.append(tag);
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
