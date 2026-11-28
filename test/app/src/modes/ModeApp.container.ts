import type { Greeting, Farewell } from "./types";

export const greeting = (): Greeting => ({ text: "hello from base" });
export const farewell = (): Farewell => ({ text: "bye from base" });
