import { UIElement, repeat, type RestProps } from "@earkeep/framework";

export interface JsxCardProps {
  title: string;
  tags?: string[];
}

/** An element written in JSX: it renders on the server as the template strings it is the twin of. */
export class JsxCard extends UIElement<JsxCardProps> {
  render({ title, tags = [], rest }: JsxCardProps & RestProps) {
    return (
      <article class={["card", tags.length > 1 && "tagged"]} style={{ borderWidth: "1px" }} {...rest}>
        <h2>{title}</h2>
        <ul>
          {repeat(
            tags,
            (t) => t,
            (t) => (
              <li data-tag={t}>{t}</li>
            ),
          )}
        </ul>
        <input prop:value={title} bool:disabled={!tags.length} />
        <button class="act" on:click$prevent$stop={() => {}} document:pointerdown$capture={() => {}}>
          go
        </button>
      </article>
    );
  }
}
