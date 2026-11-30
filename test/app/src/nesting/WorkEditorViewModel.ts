import type { WorkEditorViewModel as ViewModel } from "./WorkEditor";
import { EditorSession, EditorDoc } from "./types";

export class WorkEditorViewModel implements ViewModel {
  constructor(
    private doc: EditorDoc,
    private session: EditorSession,
  ) {}

  get docId() {
    return this.doc.id;
  }
}
