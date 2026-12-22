// trade.settlements(payment-svc)를 받아 정산서 통지·지급 완료를 파트너 알림함에 넣는다(ADR-0517 결정 1, docs/features/notify.md §4.17).
// 값은 JSON이다(토픽을 Avro로 옮길 때 이 처리기도 함께 바꾼다). 생성된 Zod SettlementEvent는 모르는 종류·까닭을 거절하므로 쓰지 않고 읽는 칸만 본다.
// 업무 키는 사건 키다. 판매자·회차·정산서로 두면 틀린 사건 하나가 보류되어 같은 키의 바른 사건까지 막는다. 알림은 서로 차례를 지킬 까닭이 없다.
// 꼴이 틀린 값은 decode가 던지지 않고 bad로 돌려준다. 던지면 업무 키가 Kafka 키(판매자 ID)가 되기 때문이다. handle이 던져 보류로 간다.
import type { ConsumedMessage, KeyedHandler } from '@peaket/platform';
import { z } from 'zod';
import type { PartnerInboxSources, SettlementNotice } from '../application/partner-inbox-sources.js';
import { statementNoticeReasonOf } from '../domain/partner-inbox.js';

export const SETTLEMENTS_TOPIC = 'trade.settlements';

const Envelope = z.object({ type: z.string() });
const Common = z.object({ promoterId: z.uuid(), eventKey: z.uuid(), occurredAt: z.iso.datetime({ offset: true }) });
const Statement = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('EVENT'), eventId: z.uuid() }),
  z.object({ kind: z.literal('PRODUCT'), periodStart: z.iso.date(), periodEnd: z.iso.date() }),
]);
const Notified = z.object({ type: z.literal('STATEMENT_NOTIFIED'), revision: z.number().int().optional(), noticeReason: z.unknown().optional() });
const Paid = z.object({ type: z.literal('PAYOUT_COMPLETED') });
const What = z.discriminatedUnion('type', [Notified, Paid]);
/** 알림을 만드는 종류. 나머지와 앞으로 생길 종류는 읽고 지나간다 */
const NOTICE_TYPES: ReadonlySet<string> = new Set(['STATEMENT_NOTIFIED', 'PAYOUT_COMPLETED']);

export type SettlementNoticeRecord =
  | { readonly kind: 'notice'; readonly notice: SettlementNotice }
  | { readonly kind: 'skip'; readonly key: string }
  | { readonly kind: 'bad'; readonly key: string; readonly error: string };

const whatOf = (w: z.output<typeof What>): SettlementNotice['what'] => (w.type === 'STATEMENT_NOTIFIED' ? { type: w.type, reason: statementNoticeReasonOf(w.noticeReason, w.revision) } : w);

function parseJson(value: Buffer | null): unknown {
  if (value === null) return undefined;
  try {
    return JSON.parse(value.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export class SettlementNoticeHandler implements KeyedHandler<SettlementNoticeRecord> {
  constructor(private readonly sources: Pick<PartnerInboxSources, 'settlement'>) {}

  decode(m: ConsumedMessage): SettlementNoticeRecord {
    const position = `${m.partition}:${m.offset}`;
    const bad = (error: string): SettlementNoticeRecord => ({ kind: 'bad', key: `bad:${position}`, error });
    const raw = parseJson(m.value);
    const envelope = Envelope.safeParse(raw);
    if (!envelope.success) return bad('정산 사건의 값이 없거나 읽지 못했다');
    if (!NOTICE_TYPES.has(envelope.data.type)) return { kind: 'skip', key: `skip:${position}` };
    const [common, statement, what] = [Common.safeParse(raw), Statement.safeParse(raw), What.safeParse(raw)];
    if (!common.success || !statement.success || !what.success) return bad('정산 사건의 꼴이 계약과 다르다');
    const { promoterId, eventKey, occurredAt } = common.data;
    return { kind: 'notice', notice: { promoterId, eventKey, occurredAt: new Date(occurredAt), what: whatOf(what.data), statement: statement.data } };
  }

  keyOf(r: SettlementNoticeRecord): string {
    return r.kind === 'notice' ? r.notice.eventKey : r.key;
  }

  eventKeyOf(r: SettlementNoticeRecord): string | undefined {
    return r.kind === 'notice' ? r.notice.eventKey : undefined;
  }

  /** @throws RangeError 꼴이 틀린 값, PartnerInboxSubjectMismatch 없는·남의 회차(둘 다 5회 뒤 보류). 저장소 오류는 그대로 던져 다시 한다 */
  async handle(r: SettlementNoticeRecord): Promise<void> {
    if (r.kind === 'bad') throw new RangeError(r.error);
    if (r.kind === 'skip') return;
    await this.sources.settlement(r.notice);
  }
}
