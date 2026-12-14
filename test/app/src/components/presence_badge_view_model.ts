import type { OnConnect, OnDisconnect } from "@earkeep/framework";
import type { PresenceBadgeViewModel as ViewModel } from "./presence_badge";

export const presenceLog: string[] = [];

export class PresenceBadgeViewModel implements ViewModel, OnConnect, OnDisconnect {
  online = false;

  connected(signal: AbortSignal) {
    signal.addEventListener("abort", () => presenceLog.push("aborted"));
    this.online = true;
    presenceLog.push("connected");
  }

  disconnected() {
    this.online = false;
    presenceLog.push("disconnected");
  }
}
