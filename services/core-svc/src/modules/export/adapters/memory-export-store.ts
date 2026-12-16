// export 메모리 저장소(단위 시험·개발).
// 내려받기 이력과 접속기록 사건(Outbox 대역)을 배열로 들고, 시험이 실패를 흉내 낼 수 있게 failNextEvent를 둔다.
// 운영 저장소는 같은 트랜잭션의 outbox 표에 쓰지만, 여기서는 순서만 같게 흉내 낸다(사건 만들기 → 기록 → 사건 넣기).
import type { AttendeeExportStore, AttendeeViewRecord } from '../domain/ports.js';
import type { AttendeeExportRecord } from '../domain/export.js';
import { DATA_ACCESSED_TOPIC, downloadAccessEvent, listAccessEvent, type DataAccessedEvent } from '../domain/data-accessed.js';

/** Outbox 대역 한 줄. 키는 Kafka 키(행위자 계정 ID)다 */
export interface MemoryOutboxEvent {
  topic: string;
  key: string;
  value: DataAccessedEvent;
}

export class MemoryAttendeeExportStore implements AttendeeExportStore {
  /** 내려받기 이력 */
  readonly rows: AttendeeExportRecord[] = [];
  /** Outbox 대역(접속기록 사건). 실제 저장소는 같은 트랜잭션의 `outbox` 표에 쓴다 */
  readonly events: MemoryOutboxEvent[] = [];
  /** 시험이 Outbox 실패를 흉내 낸다. 이력도 남지 않는다(fail-closed) */
  failNextEvent?: Error;

  async recordExport(record: AttendeeExportRecord, access: { clientIp: string }): Promise<void> {
    // 사건 만들기(검사)는 이력·Outbox를 건드리기 전에 한다
    const event = downloadAccessEvent(record, access);
    this.#failIfAsked();
    this.rows.push({ ...record });
    this.events.push({ topic: DATA_ACCESSED_TOPIC, key: event.actorAccountId, value: event });
  }

  async recordView(view: AttendeeViewRecord): Promise<void> {
    const event = listAccessEvent(view);
    this.#failIfAsked();
    this.events.push({ topic: DATA_ACCESSED_TOPIC, key: event.actorAccountId, value: event });
  }

  async list(promoterId: string, eventId: string, limit: number): Promise<AttendeeExportRecord[]> {
    return this.rows
      .filter((r) => r.promoterId === promoterId && r.eventId === eventId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  #failIfAsked(): void {
    const failure = this.failNextEvent;
    if (failure === undefined) return;
    this.failNextEvent = undefined;
    throw failure;
  }
}
