/**
 * The graph page's palette: light or dark, written as `data-theme` on `<html>` (so a stylesheet needs one selector). It
 * is read from `?theme=` (a host's link to the page may pass the palette on screen), and without one it follows the
 * system's setting live. The page has no picker of its own.
 */
export interface Theme {
  dispose(): void;
}

export function startTheme(): Theme {
  const root = document.documentElement;
  const query = matchMedia("(prefers-color-scheme: dark)");
  const asked = new URLSearchParams(location.search).get("theme");
  const fixed = asked === "light" || asked === "dark" ? asked : null;
  const follow = () => {
    root.dataset.theme = fixed ?? (query.matches ? "dark" : "light");
  };
  if (!fixed) query.addEventListener("change", follow);
  follow();
  return { dispose: () => query.removeEventListener("change", follow) };
}
