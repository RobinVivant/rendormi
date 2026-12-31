/** The slice of Cloudflare used here, so the app does not depend on the global Workers types. */
declare module 'cloudflare:workers' {
  export class DurableObject<Env> {
    constructor(ctx: import('./storage.ts').Here, env: Env)
    protected ctx: import('./storage.ts').Here
    protected env: Env
  }
}
/** Written by `scripts/build.ts`: the tables, one script per version, and which version this is. */
declare const MIGRATIONS: string[]
declare const VERSION: string
