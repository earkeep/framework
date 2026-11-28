import type { Config } from "./config";

export * from "./http/providers";

export const config = (): Config => ({ apiUrl: import.meta.env.VITE_API_URL ?? "/api" });
