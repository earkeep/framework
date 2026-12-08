/**
 * The graph page's palette pick: System, Light or Dark, written as `data-theme` on `<html>` (always light or dark, so a
 * stylesheet needs one selector; System follows the system's setting live). It is read from `?theme=`, then from what
 * was picked last (local storage), then System.
 */
export type ThemePick = "system" | "light" | "dark";
export const THEME_PICKS: ThemePick[] = ["system", "light", "dark"];
const KEY = "earkeep-graph:theme";

const isPick = (v: unknown): v is ThemePick => THEME_PICKS.includes(v as ThemePick);

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export interface Theme {
  readonly pick: ThemePick;
  /** What is drawn: light or dark. */
  readonly resolved: "light" | "dark";
  set(pick: ThemePick): void;
  /** Light to dark and back, whichever is drawn now. */
  flip(): void;
  dispose(): void;
}

export function startTheme(onChange: (pick: ThemePick) => void): Theme {
  const root = document.documentElement;
  const query = matchMedia("(prefers-color-scheme: dark)");
  const inAddress = new URLSearchParams(location.search).get("theme");
  const asked = isPick(inAddress) ? inAddress : stored();
  let pick: ThemePick = isPick(asked) ? asked : "system";
  const follow = () => {
    root.dataset.theme = pick === "system" ? (query.matches ? "dark" : "light") : pick;
  };
  query.addEventListener("change", follow);
  follow();
  const theme: Theme = {
    get pick() {
      return pick;
    },
    get resolved() {
      return root.dataset.theme === "dark" ? "dark" : "light";
    },
    set(next) {
      pick = next;
      follow();
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Refused: the pick holds until the page is reloaded.
      }
      onChange(next);
    },
    flip() {
      theme.set(theme.resolved === "dark" ? "light" : "dark");
    },
    dispose() {
      query.removeEventListener("change", follow);
    },
  };
  return theme;
}
