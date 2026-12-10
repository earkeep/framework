/** What the app's entry supplies: a boundary. */
export interface Backend {
  load(): Promise<string[]>;
  readonly name: string;
}

export interface Greeter {
  greet(name: string): string;
}

export interface ShelfOptions {
  readonly title: string;
}

export interface ShelfViewModel {
  readonly names: readonly string[];
  readonly greeting: string;
  readonly started: string;
  readonly title: string;
}

export interface ShelfRowViewModel {
  readonly text: string;
}

export interface ShelfRowProps {
  name: string;
}

export interface ColdViewModel {
  readonly text: string;
}

/** What a provider hands out when the instance is already built under another token. */
export interface PingSource {
  readonly kind?: string;
}

export interface AliasViewModel {
  readonly text: string;
}

/** A token a module-level singleton is handed out under. */
export interface SharedSource {
  readonly kind?: string;
}

export interface SharedViewModel {
  readonly text: string;
}
