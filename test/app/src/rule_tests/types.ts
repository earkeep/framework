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
