/** Stands for `cloudflare:workers` in the demo: an object there is only a place to keep things. */
export class DurableObject<E = unknown> {
  protected ctx: unknown
  protected env: E
  constructor(ctx: unknown, env: E) { this.ctx = ctx; this.env = env }
}
