import { TextDocument, lazyLog } from "./text_document";

export class UndoStack {
  entries: { index: number; line: string }[] = [];

  constructor(private doc: TextDocument) {
    lazyLog.push("undo:constructed");
  }

  push(entry: { index: number; line: string }) {
    this.entries.push(entry);
  }

  undo() {
    const entry = this.entries.pop();
    if (entry) this.doc.lines.splice(entry.index, 0, entry.line);
  }
}
