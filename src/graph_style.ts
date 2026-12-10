/**
 * The graph page's stylesheet. Everything it looks like comes from the custom properties below, which are declared
 * with `:where()` (no specificity) on `.eg-graph`, so a host's stylesheet (the plugin's `graph.stylesheet`) restyles
 * the page by setting any of them on `.eg-graph`, or the rules themselves. A colour set on `.eg-graph` also beats the
 * dark default, so a host that sets one supplies its dark value under `:root[data-theme="dark"] .eg-graph`. The defaults are neutral: a light and a
 * dark set, switched by `data-theme` on `<html>` (the page sets it from `?theme=`, else from the system's setting).
 *
 *   Colours    --eg-ground (the canvas), --eg-dot (its dots), --eg-surface (bars and panels), --eg-field (inputs and
 *              buttons), --eg-hover, --eg-border, --eg-border-field, --eg-text, --eg-text-muted, --eg-accent,
 *              --eg-on-accent (text on a solid accent or app colour), --eg-danger, --eg-scrim
 *   Kinds      --eg-view, --eg-ui, --eg-viewmodel, --eg-interface, --eg-service, --eg-boundary: each kind's line
 *              colour; its fill is that colour mixed into --eg-surface
 *   Edges      --eg-read, --eg-write, --eg-call
 *   Apps       --eg-app-0 to --eg-app-5: the chip colour of the n-th app (the n-th beyond six starts over)
 *   Type       --eg-font, --eg-font-mono
 *   Shape      --eg-radius-xs, -sm, -md, -lg, --eg-radius-pill
 *   Spacing    --eg-space-1 to --eg-space-6: the paddings and gaps
 */
export const STYLE = `
.eg-graph, .eg-graph * { box-sizing: border-box; }
:where(.eg-graph) {
  --eg-ground: #ececec; --eg-dot: #b4b4b4; --eg-surface: #fafafa; --eg-field: #f2f2f2; --eg-hover: rgba(59, 91, 219, .1);
  --eg-border: #dcdcdc; --eg-border-field: #cfcfcf; --eg-text: #1f1f1f; --eg-text-muted: #6b6b6b;
  --eg-accent: #3b6fdb; --eg-on-accent: #fff; --eg-danger: #c43d3d; --eg-scrim: rgba(0, 0, 0, .35);
  --eg-view: #3b6fdb; --eg-ui: #2f8f4a; --eg-viewmodel: #b07a10; --eg-interface: #8a8a8a; --eg-service: #3a3a3a; --eg-boundary: #a8a8a8;
  --eg-read: #3b6fdb; --eg-write: #c43d3d; --eg-call: #2f8f4a;
  --eg-app-0: #1f56c4; --eg-app-1: #2f8f4a; --eg-app-2: #b07a10; --eg-app-3: #c43d3d; --eg-app-4: #7a4fc4; --eg-app-5: #3a3a3a;
  --eg-font: system-ui, -apple-system, "Segoe UI", sans-serif; --eg-font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  --eg-radius-xs: 4px; --eg-radius-sm: 8px; --eg-radius-md: 12px; --eg-radius-lg: 16px; --eg-radius-pill: 20px;
  --eg-space-1: 4px; --eg-space-2: 8px; --eg-space-3: 16px; --eg-space-4: 24px; --eg-space-5: 32px; --eg-space-6: 40px;
}
:where([data-theme="dark"] .eg-graph) {
  --eg-ground: #121212; --eg-dot: #454545; --eg-surface: #1e1e1f; --eg-field: #2a2a2c; --eg-hover: rgba(124, 148, 255, .16);
  --eg-border: #38383c; --eg-border-field: #46464a; --eg-text: #ececec; --eg-text-muted: #a0a0a0;
  --eg-accent: #6f9bff; --eg-on-accent: #101010; --eg-danger: #ff7a7a; --eg-scrim: rgba(0, 0, 0, .55);
  --eg-view: #6f9bff; --eg-ui: #5fcf80; --eg-viewmodel: #e0b040; --eg-interface: #9a9a9a; --eg-service: #d0d0d0; --eg-boundary: #6a6a6a;
  --eg-read: #6f9bff; --eg-write: #ff7a7a; --eg-call: #5fcf80;
  --eg-app-0: #6f9bff; --eg-app-1: #5fcf80; --eg-app-2: #e0b040; --eg-app-3: #ff7a7a; --eg-app-4: #b394f0; --eg-app-5: #d0d0d0;
}
.eg-graph { position: fixed; inset: 0; overflow: hidden; background: var(--eg-ground); color: var(--eg-text); font: 13px/1.4 var(--eg-font);
  -webkit-user-select: none; user-select: none; }
.eg-details, .eg-help { -webkit-user-select: text; user-select: text; }
.eg-graph button, .eg-graph input, .eg-graph select { font: inherit; color: inherit; }

.eg-toolbar { position: absolute; top: var(--eg-space-3); left: var(--eg-space-3); max-width: calc(100% - 2 * var(--eg-space-3)); z-index: 2;
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--eg-space-2); padding: var(--eg-space-1);
  background: var(--eg-surface); border: 1px solid var(--eg-border); border-radius: var(--eg-radius-md); }
.eg-toolbar a { color: var(--eg-text); text-decoration: none; }
.eg-home { display: flex; align-items: center; height: 32px; padding: 0 var(--eg-space-2); background: var(--eg-field);
  border: 1px solid var(--eg-border-field); border-radius: var(--eg-radius-sm); }
.eg-home:hover { border-color: var(--eg-text); }
.eg-title { padding: 0 var(--eg-space-1); font-weight: 600; }
.eg-toolbar select, .eg-toolbar input { height: 32px; padding: 0 var(--eg-space-2); background: var(--eg-field);
  border: 1px solid var(--eg-border-field); border-radius: var(--eg-radius-sm); }
.eg-toolbar input { width: 240px; }
.eg-toolbar input:focus, .eg-toolbar select:focus { outline: 2px solid var(--eg-accent); outline-offset: -1px; }
.eg-toolbar select { max-width: 240px; appearance: none; -webkit-appearance: none; padding-right: var(--eg-space-4); cursor: pointer;
  background-image: linear-gradient(45deg, transparent 50%, var(--eg-text-muted) 50%), linear-gradient(135deg, var(--eg-text-muted) 50%, transparent 50%);
  background-position: calc(100% - var(--eg-space-2) - var(--eg-space-1)) 50%, calc(100% - var(--eg-space-2)) 50%; background-size: 4px 4px; background-repeat: no-repeat; }
.eg-count, .eg-zoom { color: var(--eg-text-muted); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.eg-count { padding: 0 var(--eg-space-1); }
.eg-zoom { display: inline-block; min-width: 44px; text-align: center; }
.eg-problems { color: var(--eg-danger); cursor: help; }
.eg-zoomer button:focus-visible, .eg-kinds button:focus-visible { outline: 2px solid var(--eg-accent); outline-offset: 1px; }

.eg-zoomer { position: absolute; right: var(--eg-space-3); bottom: var(--eg-space-3); z-index: 2; display: flex; align-items: center;
  gap: var(--eg-space-1); padding: var(--eg-space-1); background: var(--eg-surface); border: 1px solid var(--eg-border); border-radius: var(--eg-radius-md); }
.eg-zoomer button { padding: var(--eg-space-1) var(--eg-space-2); color: var(--eg-text-muted); cursor: pointer; background: none; border: none; border-radius: var(--eg-radius-sm); }
.eg-zoomer button:hover { color: var(--eg-text); background: var(--eg-hover); }

.eg-kinds { position: absolute; left: var(--eg-space-3); bottom: var(--eg-space-3); z-index: 1; display: grid; gap: var(--eg-space-1); padding: var(--eg-space-1);
  background: var(--eg-surface); border: 1px solid var(--eg-border); border-radius: var(--eg-radius-md); }
.eg-kinds button { padding: var(--eg-space-1) var(--eg-space-2); text-align: left; white-space: nowrap; cursor: pointer; background: var(--eg-field);
  border: 1px solid var(--eg-border-field); border-left: 4px solid var(--eg-border-field); border-radius: var(--eg-radius-sm); }
.eg-kinds button:hover { border-color: var(--eg-text); }
.eg-kind[aria-pressed="false"] { opacity: .45; text-decoration: line-through; }
.eg-kinds .eg-view { border-left-color: var(--eg-view); } .eg-kinds .eg-ui { border-left-color: var(--eg-ui); }
.eg-kinds .eg-viewmodel { border-left-color: var(--eg-viewmodel); } .eg-kinds .eg-interface { border-left-color: var(--eg-interface); }
.eg-kinds .eg-service { border-left-color: var(--eg-service); } .eg-kinds .eg-boundary { border-left-color: var(--eg-boundary); }
.eg-kinds .eg-appbtn { border-left-color: var(--eg-app); }
.eg-kinds .eg-appbtn[aria-pressed="true"] { border-color: var(--eg-accent); box-shadow: 0 0 0 3px var(--eg-hover); }
.eg-kinds hr { width: 100%; margin: var(--eg-space-1) 0; border: 0; border-top: 1px solid var(--eg-border); }

.eg-app-0 { --eg-app: var(--eg-app-0); } .eg-app-1 { --eg-app: var(--eg-app-1); } .eg-app-2 { --eg-app: var(--eg-app-2); }
.eg-app-3 { --eg-app: var(--eg-app-3); } .eg-app-4 { --eg-app: var(--eg-app-4); } .eg-app-5 { --eg-app: var(--eg-app-5); }

.eg-viewport { position: absolute; inset: 0; overflow: hidden; touch-action: none; cursor: grab; outline: none; }
.eg-viewport:active { cursor: grabbing; }
.eg-viewport:focus-visible { outline: 2px solid var(--eg-accent); outline-offset: -2px; }
.eg-grid { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; color: var(--eg-dot); }
.eg-canvas { position: relative; width: 100%; height: 100%; display: block; }
.eg-empty { position: absolute; top: var(--eg-space-6); left: 0; margin: 0; padding: var(--eg-space-4); color: var(--eg-text-muted); }

.eg-region { fill: color-mix(in srgb, var(--eg-accent) 7%, transparent); stroke: var(--eg-border); stroke-width: 1px; stroke-dasharray: 6 4;
  rx: var(--eg-radius-lg); vector-effect: non-scaling-stroke; }
.eg-cluster { --c: var(--eg-service); fill: color-mix(in srgb, var(--c) 6%, var(--eg-surface)); stroke: color-mix(in srgb, var(--c) 35%, transparent); stroke-width: 1px; }
.eg-cluster[data-cluster="ui"] { --c: var(--eg-ui); }
.eg-cluster[data-cluster="view"] { --c: var(--eg-view); }
.eg-cluster[data-cluster="viewmodel"] { --c: var(--eg-viewmodel); }
.eg-cluster-title { fill: var(--eg-text-muted); font-size: 13px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; pointer-events: none; }
.eg-region-title { fill: var(--eg-text-muted); font-size: 48px; font-weight: 700; letter-spacing: -.02em; pointer-events: none; }
.eg-region-count { fill: var(--eg-text-muted); font-size: 20px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; opacity: .7; pointer-events: none; }

.eg-edge { fill: none; stroke-width: 1.25; vector-effect: non-scaling-stroke; opacity: .55; }
.eg-e-renders { stroke: var(--eg-text-muted); }
.eg-e-uses { stroke: var(--eg-read); } .eg-e-uses-write { stroke: var(--eg-write); }
.eg-e-provides { stroke: var(--eg-call); stroke-dasharray: 6 3; }
.eg-e-implements { stroke: var(--eg-viewmodel); stroke-dasharray: 2 3; }
.eg-e-depends { stroke: var(--eg-service); } .eg-e-depends-late { stroke: var(--eg-service); stroke-dasharray: 5 3; }
.eg-e-creates { stroke: var(--eg-ui); stroke-dasharray: 8 2 2 2; }
.eg-faded { opacity: .12; }
.eg-edge-label { fill: var(--eg-text); font-size: 12px; text-anchor: middle; pointer-events: none; user-select: none; paint-order: stroke;
  stroke: var(--eg-surface); stroke-width: 4px; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.eg-far .eg-edge-label { display: none; }
.eg-hot-edge { opacity: 1; stroke-width: 2; marker-end: url(#eg-arrow); }

.eg-node { --eg-kind: var(--eg-boundary); cursor: pointer; }
.eg-node rect { fill: color-mix(in srgb, var(--eg-kind) 16%, var(--eg-surface)); stroke: var(--eg-kind); stroke-width: 1.25px; rx: var(--eg-radius-sm);
  vector-effect: non-scaling-stroke; }
.eg-node text { fill: var(--eg-text); font-size: 12px; pointer-events: none; user-select: none; }
.eg-node.eg-view { --eg-kind: var(--eg-view); } .eg-node.eg-ui { --eg-kind: var(--eg-ui); } .eg-node.eg-viewmodel { --eg-kind: var(--eg-viewmodel); }
.eg-node.eg-interface { --eg-kind: var(--eg-interface); } .eg-node.eg-service { --eg-kind: var(--eg-service); }
.eg-node.eg-interface rect { stroke-dasharray: 4 2; } .eg-node.eg-boundary rect { stroke-dasharray: 2 2; }
.eg-node.eg-dim { opacity: .18; } .eg-node.eg-hidden, .eg-cluster-group.eg-hidden { display: none; }
.eg-node.eg-near rect { stroke-width: 2px; } .eg-node.eg-selected rect { stroke: var(--eg-accent); stroke-width: 3px; }
.eg-node.eg-match rect { stroke: var(--eg-danger); stroke-width: 3px; }
.eg-far .eg-node text { display: none; }
.eg-chip rect { fill: var(--eg-app); stroke: var(--eg-surface); stroke-width: 1.5px; rx: var(--eg-radius-xs); }
.eg-chip text { fill: var(--eg-on-accent); font-size: 12px; font-weight: 600; text-anchor: middle; }

.eg-details { position: absolute; top: calc(var(--eg-space-3) + var(--eg-space-6) + var(--eg-space-3)); right: var(--eg-space-3); bottom: calc(var(--eg-space-3) + var(--eg-space-6) + var(--eg-space-3));
  width: 360px; max-width: calc(100% - 2 * var(--eg-space-3)); overflow: auto; padding: var(--eg-space-3); background: var(--eg-surface);
  border: 1px solid var(--eg-border); border-radius: var(--eg-radius-md); z-index: 1; display: none; }
.eg-has-details .eg-details { display: block; }
.eg-details header { display: flex; gap: var(--eg-space-2); align-items: baseline; flex-wrap: wrap; }
.eg-details h2 { margin: 0; font-size: 16px; font-weight: 600; word-break: break-all; }
.eg-details h3 { margin: var(--eg-space-3) 0 var(--eg-space-1); font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: var(--eg-text-muted); }
.eg-details ul { list-style: none; margin: 0; padding: 0; } .eg-details li { padding: var(--eg-space-1) 0; }
.eg-details code { font: 12px var(--eg-font-mono); } .eg-details small { color: var(--eg-text-muted); }
.eg-meta { margin: var(--eg-space-1) 0; color: var(--eg-text-muted); font: 12px var(--eg-font-mono); word-break: break-all; } .eg-meta a { color: var(--eg-accent); }
.eg-used, .eg-stories { font-family: var(--eg-font); display: flex; flex-wrap: wrap; align-items: center; gap: var(--eg-space-1); }
.eg-stories a:hover { text-decoration: underline; }
.eg-no-story { font-style: italic; }
.eg-stories button { color: var(--eg-accent); cursor: pointer; background: none; border: 0; padding: 0; font: inherit; }
.eg-app-pill { padding: 0 var(--eg-space-2); font-weight: 600; color: var(--eg-on-accent); background: var(--eg-app); border-radius: var(--eg-radius-pill); }
.eg-note { color: var(--eg-danger); }
.eg-badge { --eg-kind: var(--eg-boundary); padding: 0 var(--eg-space-2); font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em;
  border-radius: var(--eg-radius-pill); background: color-mix(in srgb, var(--eg-kind) 16%, var(--eg-surface)); border: 1px solid var(--eg-kind); }
.eg-badge.eg-view { --eg-kind: var(--eg-view); } .eg-badge.eg-ui { --eg-kind: var(--eg-ui); } .eg-badge.eg-viewmodel { --eg-kind: var(--eg-viewmodel); }
.eg-badge.eg-interface { --eg-kind: var(--eg-interface); } .eg-badge.eg-service { --eg-kind: var(--eg-service); }
.eg-link { padding: 0; text-align: left; color: var(--eg-accent); cursor: pointer; background: none; border: 0; }
.eg-link:hover { text-decoration: underline; }
.eg-marks { margin-left: var(--eg-space-2); }
.eg-mark { display: inline-block; min-width: 16px; margin-right: var(--eg-space-1); text-align: center; border-radius: var(--eg-radius-xs); font: 700 12px/16px var(--eg-font-mono);
  text-decoration: none; color: var(--eg-on-accent); cursor: help; }
.eg-mark-R { background: var(--eg-read); } .eg-mark-W { background: var(--eg-write); } .eg-mark-C { background: var(--eg-call); } .eg-mark-p { background: var(--eg-text-muted); }

.eg-help { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; background: var(--eg-scrim); }
.eg-help > div { min-width: 360px; padding: var(--eg-space-3); background: var(--eg-surface); border: 1px solid var(--eg-border); border-radius: var(--eg-radius-md); }
.eg-help h2 { margin: 0 0 var(--eg-space-2); font-size: 13px; font-weight: 600; }
.eg-help table { border-collapse: separate; border-spacing: var(--eg-space-3) var(--eg-space-2); margin: calc(-1 * var(--eg-space-2)) calc(-1 * var(--eg-space-3)); }
.eg-help td { padding: 0; vertical-align: baseline; } .eg-help td:last-child { color: var(--eg-text-muted); }
.eg-help kbd { font: 12px var(--eg-font); color: var(--eg-text); background: var(--eg-hover); border: 1px solid var(--eg-border); border-radius: var(--eg-radius-sm); padding: 0 var(--eg-space-1); }
`;
