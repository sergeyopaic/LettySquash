/** `/?demo` opens the app with sample matches, for people who only want to look around. */
export const isDemo = (): boolean => new URLSearchParams(window.location.search).has('demo');

/**
 * Where the app keeps its records. The demo uses the tab's own storage, so it can never
 * read or change somebody's real matches, and it is gone when the tab is closed.
 * A function, because merely touching the storage throws when the browser blocks it.
 */
export const appStorage = (): Storage => (isDemo() ? window.sessionStorage : window.localStorage);
