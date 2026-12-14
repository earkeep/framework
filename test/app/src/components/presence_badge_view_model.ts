import type { OnConnect, OnDisconnect } from "@earkeep/framework";
import type { PresenceBadgeViewModel as ViewModel } from "./presence_badge";

export const presenceLog: string[] = [];
/** Makes the abort listener of the next connection throw. */
export const presenceFaults = { abort: false };

export class PresenceBadgeViewModel implements ViewModel, OnConnect, OnDisconnect {
  online = false;

  connected(signal: AbortSignal) {
    signal.addEventListener("abort", () => {
      presenceLog.push("aborted");
      if (presenceFaults.abort) throw new Error("abort listener failed");
    });
    this.online = true;
    presenceLog.push("connected");
  }

  disconnected() {
    this.online = false;
    presenceLog.push("disconnected");
  }
}
