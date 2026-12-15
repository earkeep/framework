export interface GuardedViewModel {
  readonly state: string;
  readonly data: string;
}

export interface ProbeProps {
  label: string;
}

export interface ProbeViewModel {
  readonly shown: string;
}

export interface SignalViewModel {
  readonly online: boolean;
}

export interface QuietViewModel {
  readonly online: boolean;
}

/** What Pong asks for: Ping is the class behind it. */
export interface Pinger {
  readonly pong: unknown;
}

export interface CycleViewModel {
  readonly text: string;
}

export interface WatchViewModel {
  readonly n: number;
  bump(): void;
}

export interface LazyViewModel {
  readonly shown: string;
  checkLater(): void;
  makeItems(): void;
}

export interface OrderViewModel {
  readonly text: string;
}
