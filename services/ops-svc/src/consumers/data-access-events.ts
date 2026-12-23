// ops-svc Kafka 소비자: audit.data-accessed(관리 계정 개인정보 접근 사건, DataAccessed).
// core-svc가 Outbox로 낸다: export 모듈은 파트너 예매자 명단 보기·내려받기(소유자 결정 2026-11-16 OPEN[43], ADR-0278),
// shop 모듈은 굿즈 배송지 보기·배송 명단 내려받기(ADR-0531).
// 받은 사건을 `admin_data_access` 행으로 풀어 저장소가 감사 체인 기록과 한 트랜잭션에 쓴다.
// 업무 키는 eventKey다(사건마다 독립이라 보류된 하나가 같은 사람의 뒤 기록을 막지 않는다).
// 계약 모양이 아니거나, 모양 규칙을 어기거나, 같은 eventKey에 다른 내용이면 던져 5회 뒤 held_event로 간다. 같은 내용은 성공(duplicate)이다.
// 이 파일은 Kafka 클라이언트를 싣지 않는다(start.ts가 싣는다).
import { DataAccessed } from '@peaket/contracts/asyncapi';
import { type Clock, type ConsumedMessage, type KeyedHandler } from '@peaket/platform';
import { adminDataAccessRowOf, type AdminDataAccessStore } from '../modules/audit/index.js';

export const DATA_ACCESSED_TOPIC = 'audit.data-accessed';

/** 읽은 값: 계약 모양의 사건, 또는 모양이 틀린 메시지(보류한다) */
export type DataAccessRecord = { kind: 'event'; event: DataAccessed } | { kind: 'bad'; key: string; error: string };

export class DataAccessEventsHandler implements KeyedHandler<DataAccessRecord> {
  constructor(
    private readonly store: AdminDataAccessStore,
    private readonly clock: Clock,
  ) {}

  decode(m: ConsumedMessage): DataAccessRecord {
    const msgKey = m.key ?? '';
    const bad = (error: string): DataAccessRecord => ({ kind: 'bad', key: `bad:${m.topic}:${msgKey}`, error });
    if (m.value === null) return bad('접근 기록 사건의 값이 없다');
    let v: unknown;
    try {
      v = JSON.parse(m.value.toString('utf8')) as unknown;
    } catch {
      return bad('접근 기록 사건의 값을 읽지 못했다');
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('접근 기록 사건의 값이 객체가 아니다');
    const parsed = DataAccessed.safeParse(v);
    if (!parsed.success) return bad('접근 기록 사건이 계약 모양이 아니다');
    return { kind: 'event', event: parsed.data };
  }

  /** 업무 키: eventKey(=`admin_data_access.id`). 같은 사건만 한 줄로 처리된다 */
  keyOf(e: DataAccessRecord): string {
    return e.kind === 'event' ? e.event.eventKey : e.key;
  }

  eventKeyOf(e: DataAccessRecord): string | undefined {
    return e.kind === 'event' ? e.event.eventKey : undefined;
  }

  /**
   * @throws RangeError 모양이 틀린 메시지, 모양 규칙 위반, 같은 eventKey에 다른 내용(conflict).
   *   셋 다 다시 해도 같으므로 5회 [가정] 뒤 보류 표로 간다. 같은 내용(duplicate)은 성공이다.
   */
  async handle(e: DataAccessRecord): Promise<void> {
    if (e.kind === 'bad') throw new RangeError(e.error);
    const row = adminDataAccessRowOf(e.event, this.clock.now());
    const result = await this.store.record(row);
    if (result === 'conflict') throw new RangeError('같은 eventKey의 다른 내용이라 접근 기록을 쓰지 않았다(admin-data-access-conflict)');
  }
}
