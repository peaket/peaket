// 매표 경로의 DPoP 증명 재사용 차단(offline-gate §6.1과 같은 규칙). 증명은 요청 주소에 묶이므로 ticket-svc와 저장소를 나눠 써도 된다.
import type { DpopReplayStore, HotRedis } from '@peaket/platform';

export class RedisDpopReplay implements DpopReplayStore {
  constructor(private readonly redis: HotRedis) {}

  async claim(jti: string, ttlMs: number): Promise<boolean> {
    const key = `scanner:dpop:${jti}`;
    return (await this.redis.command(['SET', key, '1', 'NX', 'PX', String(ttlMs)], { key })) === 'OK';
  }
}
