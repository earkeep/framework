// A small highlighter for the landing page's examples, run by build.js so the page needs no script to show them:
// comments, strings, template strings (with their `${}` holes), keywords, decorators and capitalised names (types and
// classes).
const keywords = new Set(
  "import export from type interface class extends implements const let return readonly async await new private public static as satisfies typeof void if else for of in it".split(
    " ",
  ),
);
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const span = (cls, text) => `<span class="${cls}">${escape(text)}</span>`;

// The index just past the template string that starts at `from` (a backtick), holes and nested templates included.
function templateEnd(code, from) {
  let i = from + 1;
  while (i < code.length) {
    if (code[i] === "\\") i += 2;
    else if (code[i] === "`") return i + 1;
    else if (code[i] === "$" && code[i + 1] === "{") i = holeEnd(code, i + 2);
    else i++;
  }
  return i;
}

// The index just past the `}` that closes a hole whose body starts at `from`.
function holeEnd(code, from) {
  let depth = 1;
  let i = from;
  while (i < code.length && depth) {
    if (code[i] === "`") i = templateEnd(code, i);
    else {
      if (code[i] === "{") depth++;
      else if (code[i] === "}") depth--;
      i++;
    }
  }
  return i;
}

function template(code) {
  let out = "";
  let text = "";
  let i = 1;
  const flush = () => {
    if (text) out += span("s", text);
    text = "";
  };
  while (i < code.length - 1) {
    if (code[i] === "$" && code[i + 1] === "{") {
      flush();
      const end = holeEnd(code, i + 2);
      out += "${" + highlight(code.slice(i + 2, end - 1)) + "}";
      i = end;
    } else text += code[i++];
  }
  flush();
  return span("s", "`") + out + span("s", "`");
}

export function highlight(code) {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const rest = code.slice(i);
    let m;
    if (rest.startsWith("//")) {
      const end = code.indexOf("\n", i);
      const stop = end < 0 ? code.length : end;
      out += span("c", code.slice(i, stop));
      i = stop;
    } else if (rest[0] === "`") {
      const end = templateEnd(code, i);
      out += template(code.slice(i, end));
      i = end;
    } else if ((m = /^"(?:[^"\\\n]|\\.)*"/.exec(rest) ?? /^'(?:[^'\\\n]|\\.)*'/.exec(rest))) {
      out += span("s", m[0]);
      i += m[0].length;
    } else if ((m = /^@[A-Za-z]+/.exec(rest))) {
      out += span("k", m[0]);
      i += m[0].length;
    } else if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      out += keywords.has(m[0]) ? span("k", m[0]) : /^[A-Z]/.test(m[0]) ? span("t", m[0]) : escape(m[0]);
      i += m[0].length;
    } else {
      out += escape(rest[0]);
      i++;
    }
  }
  return out;
}
