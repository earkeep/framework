/**
 * Compile-time switches. The Vite plugin defines them, so a build can leave out what it never runs;
 * outside Vite import.meta.env is undefined and every feature stays on.
 */

/** Off in a build with \`serverRender: false\`: hydration, state handover and pending-task events are left out. */
// @ts-ignore: import.meta.env is Vite's.
export const SERVER_RENDER: boolean = import.meta.env?.EARKEEP_SERVER_RENDER !== false;

/** On in the dev server only: builds leave hot updates out. */
// @ts-ignore: import.meta.env is Vite's.
export const HOT: boolean = import.meta.env?.EARKEEP_HOT !== false;

/** Development builds check more; Vite replaces this with false in production. */
// @ts-ignore: import.meta.env is Vite's; outside Vite it is undefined and checks stay on.
export const DEV: boolean = import.meta.env?.DEV !== false;
