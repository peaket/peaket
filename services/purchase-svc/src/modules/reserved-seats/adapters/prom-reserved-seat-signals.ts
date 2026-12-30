// 유보석 지표(docs/features/reserved-seats.md §10). 모든 파드가 같은 데이터베이스에서 읽으므로 볼 때 max()를 쓴다.
import { Gauge, type Registry } from '@peaket/platform';
import type { ReservedSeatSignals } from '../domain/ports.js';

export class PromReservedSeatSignals implements ReservedSeatSignals {
  readonly #unsynced = new Gauge({ name: 'purchase_reserved_seats_unsynced_oldest_seconds', help: '좌석 저장소와 가장 오래 어긋난 유보석의 나이(초). 없으면 0', registers: [] });
  readonly #issuing = new Gauge({ name: 'purchase_invitation_issuing_oldest_seconds', help: '표를 만들지 못한 채 가장 오래된 초대권의 나이(초). 없으면 0', registers: [] });

  register(registry: Registry): this {
    for (const metric of [this.#unsynced, this.#issuing]) registry.registerMetric(metric);
    return this;
  }

  backlog(q: Parameters<ReservedSeatSignals['backlog']>[0]): void {
    this.#unsynced.set(q.unsyncedOldestSeconds);
    this.#issuing.set(q.issuingOldestSeconds);
  }
}
