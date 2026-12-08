// A real class for the analyzer; tests hand in their own view model.
import type { RenderedHostViewModel as ViewModel } from "./rendered_host";

export class RenderedHostViewModel implements ViewModel {
  text = "";
  aside = "";
  seen: string[] = [];
}
