import type { Lazy } from "@earkeep/framework/di";
import { UndoStack } from "./undo_stack";

export const lazyLog: string[] = [];

export class TextDocument {
  lines: string[] = ["a", "b", "c"];

  constructor(private undo: Lazy<UndoStack>) {
    lazyLog.push("document:constructed");
  }

  remove(index: number) {
    const [line] = this.lines.splice(index, 1);
    this.undo.get().push({ index, line });
  }
}
