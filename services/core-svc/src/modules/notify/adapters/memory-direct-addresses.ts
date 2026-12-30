import type { DirectAddresses } from '../domain/fan-notify-ports.js';

/** 시험·개발 조립용. 이 프로세스 안에만 둔다 */
export class MemoryDirectAddresses implements DirectAddresses {
  readonly #rows = new Map<string, { email: string; expiresAt: Date }>();

  async put(dedupKey: string, email: string, expiresAt: Date): Promise<void> {
    if (!this.#rows.has(dedupKey)) this.#rows.set(dedupKey, { email, expiresAt });
  }

  async get(dedupKey: string, now: Date): Promise<string | undefined> {
    const row = this.#rows.get(dedupKey);
    return row && row.expiresAt > now ? row.email : undefined;
  }

  async delete(dedupKey: string): Promise<void> {
    this.#rows.delete(dedupKey);
  }
}
