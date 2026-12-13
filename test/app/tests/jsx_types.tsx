import { UIElement, createRef } from "@earkeep/framework";
import { JsxTagChip } from "../src/jsx/jsx_tag_chip";
import { DeclaredPicker, OptionalDetails } from "../src/events/declared_events";
import { JsxFeatures } from "../src/jsx/jsx_features";

export const ok = <JsxTagChip label="a" removable data-x="1" class={["a"]} on:click={(e) => e.currentTarget.localName} />;
// @ts-expect-error label is required
export const missing = <JsxTagChip />;
// @ts-expect-error wrong type
export const wrong = <JsxTagChip label={3} />;
export const asProp = <JsxTagChip prop:label="a" bool:removable={Math.random() > 0.5} />;
// @ts-expect-error a flag is a bool: attribute, or bare
export const flag = <JsxTagChip label="a" removable={true === Boolean(1)} />;
// @ts-expect-error unknown attribute
export const input = <input valu="x" />;
export const input2 = <input value="x" on:input={(e) => e.currentTarget.value.length} tabindex={1} />;
// @ts-expect-error onClick is on:click
export const input3 = <input onClick={() => 1} />;
// @ts-expect-error wrong event payload
export const input5 = <input on:input={(e: KeyboardEvent) => e.key} />;
// @ts-expect-error not a string
export const input4 = <input value={3} />;
export const s = (
  <svg viewBox="0 0 1 1">
    <circle foo={1} />
  </svg>
);
export const c = <x-whatever foo={1} />;
export const e1 = <div document:keydown={(e) => e.key} window:resize={() => 1} on:custom={() => 1} prop:x={1} bool:inert={true} />;

// A function is not a component.
const Fn = (props: { label: string }) => <p>{props.label}</p>;
// @ts-expect-error only tags and element classes are tags
export const fn = <Fn label="a" />;
// A framework element's props: names and types.
export const propOk = <JsxFeatures prop:items={["a"]} width={3} prop:data={{ n: 1 }} bool:on={true} />;
// @ts-expect-error not a number
export const propWrong = <JsxFeatures width="wide" />;
// @ts-expect-error items is an array, an attribute cannot carry it
export const propAttr = <JsxFeatures items={["a"]} />;
// @ts-expect-error an array of the wrong type
export const propWrongProp = <JsxFeatures prop:items={[1]} />;
// @ts-expect-error the element declares no prop of that name
export const propUnknown = <JsxFeatures prop:nope={1} />;
// @ts-expect-error bool: names a boolean prop
export const boolNotBool = <JsxFeatures bool:width={true} />;
// A handler's event is the one its name says, on the element and on a framework element.
export const handlers = (
  <div>
    <input on:keydown={(e) => e.key.length} on:input={(e) => e.currentTarget.value} />
    <JsxTagChip label="a" on:click={(e) => e.currentTarget.localName} />
  </div>
);
// @ts-expect-error a keyboard event is not an input event
export const wrongHandler = <input on:input={(e: KeyboardEvent) => e.key} />;
// @ts-expect-error a pointer handler on a keydown
export const wrongHandler2 = <div document:keydown={(e: PointerEvent) => e.pointerId} />;
// A ref is for its own element, or a wider type.
export const refDiv = <div ref={createRef<HTMLDivElement>()} />;
export const refWide = <div ref={createRef<HTMLElement>()} />;
export const refFn = <input ref={(el: HTMLInputElement | null) => el?.value} />;
// @ts-expect-error a ref made for an input
export const refWrong = <div ref={createRef<HTMLInputElement>()} />;
// @ts-expect-error a ref made for an anchor
export const refWrong2 = <input ref={createRef<HTMLAnchorElement>()} />;
// @ts-expect-error a callback for another element
export const refWrong3 = <div ref={(el: HTMLInputElement | null) => el?.value} />;
// Every required prop is required, in whichever form it is given.
export class Two extends UIElement<{ a: string; b: string[]; c: boolean }> {
  render() {
    return <i />;
  }
}
export const twoOk = <Two a="x" prop:b={["y"]} bool:c={true} />;
export const twoOk2 = <Two prop:a="x" prop:b={[]} prop:c={false} />;
// @ts-expect-error b and c are missing
export const twoMissing = <Two a="x" />;
// @ts-expect-error a and c are missing
export const twoMissing2 = <Two prop:b={[]} />;
// @ts-expect-error c is missing
export const twoMissing3 = <Two a="x" prop:b={[]} />;
// Enumerated and numeric attributes take their text.
export const text = <div spellcheck="false" draggable="true" tabindex="1" hidden />;

// Declared events: a parent handler gets the CustomEvent of the declared detail.
export const declaredOk = (
  <DeclaredPicker
    label="a"
    on:pick={(e) => e.detail.length}
    on:pick-two={(e) => e.detail.a + 1}
    on:back={(e) => e.detail === null}
    on:click={(e) => e.currentTarget.localName}
  />
);
// A descendant's event that bubbles up is not declared here: its handler is given an any event.
export const declaredBubbled = <DeclaredPicker label="a" on:act={(e) => e.detail} />;
// @ts-expect-error pick's detail is a string
export const declaredWrong = <DeclaredPicker label="a" on:pick={(e: CustomEvent<number>) => e.detail} />;
// An element that declares none still takes any on:name.
export const undeclared = <JsxTagChip label="a" on:remove={() => 1} />;
// An any detail stays any; undefined among the values arrives as null.
export const looseDetail = (
  <OptionalDetails on:loose={(e) => e.detail.a} on:opt={(e) => e.detail?.length} on:some={(e) => e.detail?.length} />
);

// Listener modifiers follow the event name after a `$`; the event stays typed through them.
export const modifiersOk = (
  <form
    on:submit$prevent={(e) => e.currentTarget.localName}
    document:pointerdown$capture={(e) => e.clientX}
    window:resize$passive={() => 1}
  >
    <input on:input$stop$self={(e) => e.currentTarget.value.length} />
  </form>
);
export const declaredModifiers = (
  <DeclaredPicker
    label="a"
    on:pick$stop={(e) => e.detail.length}
    on:pick-two$stop$self={(e) => e.detail.a + 1}
    on:click$stop={(e) => e.clientX}
  />
);
// @ts-expect-error a keyboard event is not an input event, modifiers or not
export const wrongModifiersHandler = <input on:input$stop={(e: KeyboardEvent) => e.key} />;
// @ts-expect-error pick's detail is a string, with a modifier too
export const declaredModifiersWrong = <DeclaredPicker label="a" on:pick$stop={(e: CustomEvent<number>) => e.detail} />;
