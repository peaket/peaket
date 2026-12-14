// 조사 적재 신호의 지표(docs/streaming.md §6.4, docs/observability.md §5 조사 수집 신호, LCH-240, F-04-10).
// 칸 이름·값·회차 같은 밖에서 온 값은 라벨에 올리지 않는다. 그래서 두 지표 모두 라벨이 없고 0에서 시작한다.
import { Counter, type Registry } from '@prometheus-io/client';
import type { InvSignals } from './sink.js';

export function createInvSignals(registry: Registry): InvSignals {
  // 공연 날짜를 몰라 싣지 못한 사건 수(계획 F-04-10 §1.2 2). SEV3 후보 판단의 원천이다.
  const eventDateMissing = new Counter({
    name: 'inv_event_date_missing_total',
    help: '공연 날짜가 없어 버린 조사 사건 수(SEV3 후보)',
    registers: [registry],
  });
  // 경보는 없다(소유자 결정 2026-12-14). 늘면 보내는 쪽과 계약이 어긋났다는 뜻이다.
  const unknownRequestFields = new Counter({
    name: 'inv_request_unknown_fields_total',
    help: '조사 요청 기록에 온 정해 두지 않은 칸의 수',
    registers: [registry],
  });
  return {
    loaded: () => undefined,
    skipped: () => undefined,
    rejected: () => undefined,
    eventDateMissing: (n) => eventDateMissing.inc(n),
    unknownRequestFields: (n) => unknownRequestFields.inc(n),
  };
}
