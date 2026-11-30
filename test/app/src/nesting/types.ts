import type { OnStart, OnStop } from "@earkeep/framework";
import { log } from "../lifecycle/log";

export class TabInfo {
  constructor(readonly id: string) {}
}

export class EditorDoc {
  text = "";
  constructor(
    readonly id: string,
    readonly tabId: string,
  ) {}
}

/** Lives in the root container. */
export class OuterModel implements OnStart, OnStop {
  start() {
    log.push("outer:start");
  }

  stop() {
    log.push("outer:stop");
  }
}

/** Depends on a binding of the editor's container, so it lives there: one per editor. */
export class EditorSession implements OnStart, OnStop {
  constructor(
    private doc: EditorDoc,
    private outer: OuterModel,
  ) {}

  start(signal: AbortSignal) {
    log.push(`session:start ${this.doc.id}`);
    signal.addEventListener("abort", () => log.push(`session:aborted ${this.doc.id}`));
  }

  stop() {
    log.push(`session:stop ${this.doc.id}`);
  }
}

export const created = { workField: 0, workTab: 0 };
