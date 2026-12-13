import type { User } from "./api";

/** Global session state (Svelte 5 runes). */
export const session = $state<{ user: User | null; loaded: boolean }>({ user: null, loaded: false });
