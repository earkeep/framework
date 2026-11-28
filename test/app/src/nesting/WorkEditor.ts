import { ViewElement, html } from "@earkeep/framework";
import * as container from "./WorkEditor.container";

export interface WorkEditorProps {
  docId: string;
}

export interface WorkEditorViewModel {
  readonly docId: string;
}

export class WorkEditor extends ViewElement<WorkEditorViewModel, WorkEditorProps> {
  static container = container;

  render() {
    return html``;
  }
}
