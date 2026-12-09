// Types for cache-policy.mjs, which stays plain JavaScript so the production
// start script runs on any Node 22 without a TypeScript step.
export declare const IMMUTABLE: string
export declare const PUBLIC_FILE: string
export declare function cacheControlFor(pathname: string): string
