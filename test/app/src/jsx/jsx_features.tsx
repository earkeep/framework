import { UIElement, choose, createRef, type Template } from "@earkeep/framework";
import { JsxTagChip } from "./jsx_tag_chip";

export interface JsxFeaturesProps {
  mode?: "a" | "b" | "c";
  width?: number;
  items?: string[];
  on?: boolean;
  data?: { n: number };
}

/** Every piece of the JSX syntax once: what a test of the lowering looks at. */
export class JsxFeatures extends UIElement<JsxFeaturesProps> {
  log: string[] = [];
  #ref = createRef<HTMLElement>();
  /** Seen from outside to tell which element the callback ref was given. */
  seen: string | null = null;

  /** A method as a handler: called on this element. */
  save(e: Event) {
    this.log.push(`save ${e.type} ${this === (this as unknown)}`);
  }

  render({ mode = "a", width = 10, items = [], on = false, data }: JsxFeaturesProps) {
    return (
      <div
        id="root"
        class={["box", on && "on", { wide: width > 5 }]}
        style={{ width: `${width}px`, backgroundColor: "red", opacity: null }}
      >
        <p title="a &amp; b" data-x="1" aria-label={mode}>
          Text &amp; entities, {mode} and {width}
        </p>
        {/* a comment */}
        <small>first line second line</small>
        <button onClick={this.save} onDblClick={() => this.log.push("dbl")} document:onKeyDown={() => this.log.push("key")}>
          save
        </button>
        <input
          value="x"
          disabled={on}
          readonly
          attr:data-kind={"text"}
          prop:foo={data}
          bool:inert={on}
          on:my-event={() => this.log.push("custom")}
        />
        <section ref={this.#ref}>
          {items.map((i) => (
            <JsxTagChip label={i} />
          ))}
        </section>
        <x-jsx-tag-chip label="lower" removable />
        <ul>
          {choose(
            mode,
            {
              a: () => <li>mode a</li>,
              b: () => (
                <li>
                  mode <b>b</b>
                </li>
              ),
            },
            () => (
              <li>other</li>
            ),
          )}
        </ul>
        <svg viewBox="0 0 10 10" width={width}>
          <circle cx="5" cy="5" r={on ? 4 : 2} />
        </svg>
        <slot name="extra" />
        <canvas ref={(el: HTMLCanvasElement | null) => (this.seen = el ? el.localName : null)} />
        {on ? <em>on</em> : null}
        {this.sub(on)}
      </div>
    );
  }

  /** A helper returning a template, as an expression. */
  sub(on: boolean): Template {
    return <i>{on ? "yes" : "no"}</i>;
  }
}
