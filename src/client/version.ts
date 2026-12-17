declare const __APP_VERSION__: string | undefined;

/** Game version from package.json, injected by Vite at build time ("dev" when not built by Vite). */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
