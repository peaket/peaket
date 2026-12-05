// 후보 중복 표시의 Valkey 구현(F-04-21-consume, docs/data.md §3 tr:rc:{eventKey}, 계획 §3.4).
// SET … PX 600000 하나다. 효과를 낸 뒤 mark하므로, 효과 전에 죽으면 다음 묶음에서 같은 후보를 다시 처리한다.
import type { HotRedis } from '@peaket/platform';
import { REASSESS_WINDOW_MS } from '../domain/reassess-ports.js';
import type { CandidateDedupe } from '../domain/reassess-ports.js';

/** 정적 검사(계획 §6.1)가 tr:rc: 밖의 키를 만들지 않는지 본다 */
const PREFIX = 'tr:rc:';

export class RedisCandidateDedupe implements CandidateDedupe {
  constructor(private readonly redis: HotRedis) {}

  async has(eventKey: string): Promise<boolean> {
    const key = `${PREFIX}${eventKey}`;
    const v = await this.redis.command(['GET', key], { key });
    return v !== null && v !== undefined;
  }

  async mark(eventKey: string): Promise<void> {
    const key = `${PREFIX}${eventKey}`;
    await this.redis.command(['SET', key, '1', 'PX', String(REASSESS_WINDOW_MS)], { key });
  }
}
