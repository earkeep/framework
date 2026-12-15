/** Parsing pages and markup into the server DOM, and serializing them back. */
import { describe, it, expect } from "vitest";
import { CustomElementRegistry, Document, connectTree, type Element } from "../../src/ssr/dom/nodes.ts";
import { CSSStyleSheet } from "../../src/ssr/dom/css.ts";
import { parseDocument, parseFragment, serializeChildren, serializeDocument, serializeElement } from "../../src/ssr/dom/html.ts";

function page(html: string) {
  const doc = new Document(new CustomElementRegistry());
  parseDocument(html, doc);
  connectTree(doc);
  return doc;
}

describe("parsing", () => {
  it("builds a whole page, dropping its doctype", () => {
    const doc = page("<!doctype html><title>T</title><p class=a>x<!--c--></p>");
    expect(serializeDocument(doc)).toBe('<!DOCTYPE html><html><head><title>T</title></head><body><p class="a">x<!--c--></p></body></html>');
  });

  it("parses markup in its context, SVG with its namespace and prefixed attributes", () => {
    const doc = page("<table></table>");
    const table = doc.body!.firstElementChild!;
    const rows = parseFragment("<tr><td>1</td></tr>", table);
    // As a browser does: rows in a table get their body; outside one, the row's tags are dropped.
    expect(serializeChildren(rows as never)).toBe("<tbody><tr><td>1</td></tr></tbody>");
    expect(serializeChildren(parseFragment("<tr><td>1</td></tr>", doc.body!) as never)).toBe("1");
    const svg = parseFragment('<svg viewBox="0 0 1 1"><use xlink:href="#a"/><foreignObject></foreignObject></svg>', doc.body!);
    const el = svg.firstChild as Element;
    expect([el.namespaceURI, el.getAttribute("viewBox"), (el.firstChild as Element).getAttribute("xlink:href")]).toEqual([
      "http://www.w3.org/2000/svg",
      "0 0 1 1",
      "#a",
    ]);
    expect(serializeElement(el)).toBe('<svg viewBox="0 0 1 1"><use xlink:href="#a"></use><foreignObject></foreignObject></svg>');
  });

  it("puts a template's markup in its content", () => {
    const doc = page("<template><b>in</b><template><i>deeper</i></template></template>");
    const template = doc.head!.firstElementChild!;
    expect(template.childNodes).toEqual([]);
    expect(serializeElement(template)).toBe("<template><b>in</b><template><i>deeper</i></template></template>");
  });
});

describe("serializing", () => {
  it("escapes text and attributes, keeps raw text and void elements as they are", () => {
    const doc = page("");
    const body = doc.body!;
    const p = doc.createElement("p");
    p.setAttribute("title", 'a "b" & c d <e>');
    p.append('<x> & "y" ');
    const style = doc.createElement("style");
    style.append("a > b { content: '&' }");
    const br = doc.createElement("br");
    const empty = doc.createElement("input");
    empty.setAttribute("disabled", "");
    body.append(p, style, br, empty);
    expect(serializeChildren(body)).toBe(
      '<p title="a &quot;b&quot; &amp; c&nbsp;d <e>">&lt;x&gt; &amp; "y"&nbsp;</p><style>a > b { content: \'&\' }</style><br><input disabled>',
    );
  });

  it("writes shadow roots as declarative shadow DOM when asked, with their stylesheets (SSR-9)", () => {
    const doc = page("");
    const host = doc.createElement("x-host");
    host.append("light");
    const root = host.attachShadow({ mode: "closed", delegatesFocus: true });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("b { color: red } i::after { content: '</style>' }");
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = "<b>shadow</b>";
    expect(serializeElement(host)).toBe("<x-host>light</x-host>");
    expect(serializeElement(host, { shadowRoots: true })).toBe(
      `<x-host><template shadowrootmode="closed" shadowrootdelegatesfocus><style data-earkeep-style>b { color: red }\ni::after { content: '<\\/style>' }</style><b>shadow</b></template>light</x-host>`,
    );
    const open = doc.createElement("x-open");
    open.attachShadow({ mode: "open" });
    expect(serializeElement(open, { shadowRoots: true })).toBe('<x-open><template shadowrootmode="open"></template></x-open>');
  });

  it("leaves out what it is told to", () => {
    const doc = page("<p>keep</p><p>drop</p>");
    const [, drop] = doc.body!.children;
    expect(serializeDocument(doc, { strip: new Set([drop]) })).toBe("<!DOCTYPE html><html><head></head><body><p>keep</p></body></html>");
  });

  it("writes an empty document as its doctype", () => {
    expect(serializeDocument(new Document())).toBe("<!DOCTYPE html>");
  });
});
