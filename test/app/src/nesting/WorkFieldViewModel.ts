import type { WorkFieldViewModel as ViewModel } from "./WorkField";
import { TabInfo, EditorDoc, OuterModel, created } from "./types";

/** Needs bindings of both the tab and the editor: built by the editor's container. */
export class WorkFieldViewModel implements ViewModel {
  constructor(
    private tab: TabInfo,
    private doc: EditorDoc,
    private outer: OuterModel,
  ) {
    created.workField++;
  }

  get label() {
    return `${this.tab.id}/${this.doc.id}`;
  }

  get text() {
    return this.doc.text;
  }

  set text(value: string) {
    this.doc.text = value;
  }
}
