import type { Greeting } from "./types";

// Layered over ModeApp.container.ts when Vite runs in "test" mode (as Vitest does).
export const greeting = (): Greeting => ({ text: "hello from test" });
