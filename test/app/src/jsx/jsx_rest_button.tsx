import { UIElement, type RestProps } from "@earkeep/framework";

export interface JsxRestButtonProps {
  label?: string;
}

/** `RestButton` written in JSX: what it does not declare goes on to the button it draws. */
export class JsxRestButton extends UIElement<JsxRestButtonProps> {
  render(props: JsxRestButtonProps & RestProps) {
    return (
      <button class="inner" {...props.rest}>
        {props.label}
      </button>
    );
  }
}
