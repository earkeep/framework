import { JsxTagChip } from "./jsx_tag_chip";

export const ok = <JsxTagChip label="a" removable data-x="1" class={["a"]} onClick={(e) => e.currentTarget.localName} />;
// @ts-expect-error label is required
export const missing = <JsxTagChip />;
// @ts-expect-error wrong type
export const wrong = <JsxTagChip label={3} />;
// @ts-expect-error unknown attribute
export const input = <input valu="x" />;
export const input2 = <input value="x" onInput={(e) => e.currentTarget.value.length} tabindex={1} />;
// @ts-expect-error wrong event
export const input3 = <input onClik={() => 1} />;
// @ts-expect-error not a string
export const input4 = <input value={3} />;
export const s = (
  <svg viewBox="0 0 1 1">
    <circle foo={1} />
  </svg>
);
export const c = <x-whatever foo={1} />;
export const e1 = <div document:onKeyDown={(e) => e.key} window:onResize={() => 1} on:custom={() => 1} prop:x={1} />;
