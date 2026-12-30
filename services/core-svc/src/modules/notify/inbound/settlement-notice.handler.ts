// trade.settlements(payment-svc)를 받아 정산서 통지·지급 완료를 파트너 알림함에 넣는다(ADR-0517 결정 1, docs/features/notify.md §4.17).
// 값은 JSON이다(토픽을 Avro로 옮길 때 이 처리기도 함께 바꾼다). 생성된 Zod SettlementEvent는 모르는 종류·까닭을 거절하므로 쓰지 않고 읽는 칸만 본다.
// 업무 키는 사건 키다. 판매자·회차·정산서로 두면 틀린 사건 하나가 보류되어 같은 키의 바른 사건까지 막는다. 알림은 서로 차례를 지킬 까닭이 없다.
// 꼴이 틀린 값은 decode가 던지지 않고 bad로 돌려준다. 던지면 업무 키가 Kafka 키(판매자 ID)가 되기 때문이다. handle이 던져 보류로 간다.
import type { ConsumedMessage, KeyedHandler } from '@peaket/platform';
import { z } from 'zod';
import type { PartnerInboxSources, SettlementNotice } from '../application/partner-inbox-sources.js';
import type { SettlementWebhook, WebhookSources } from '../application/webhook-sources.js';
import { PAYOUT_HOLD_REASONS, statementNoticeReasonOf } from '../domain/partner-inbox.js';

export const SETTLEMENTS_TOPIC = 'trade.settlements';

const Envelope = z.object({ type: z.string() });
const Common = z.object({ promoterId: z.uuid(), eventKey: z.uuid(), occurredAt: z.iso.datetime({ offset: true }) });
const Statement = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('EVENT'), eventId: z.uuid() }),
  z.object({ kind: z.literal('PRODUCT'), periodStart: z.iso.date(), periodEnd: z.iso.date() }),
]);
const Notified = z.object({ type: z.literal('STATEMENT_NOTIFIED'), revision: z.number().int().optional(), noticeReason: z.unknown().optional() });
const Paid = z.object({ type: z.literal('PAYOUT_COMPLETED') });
const Failed = z.object({ type: z.literal('PAYOUT_FAILED') });
/** 보류는 까닭이나 새 지급일이 있을 때만 알린다. 둘 다 없는 것은 승인이 늦어 미룬 것이고, 그 알림은 ops-svc가 보낸다 */
const Held = z.object({ type: z.literal('PAYOUT_HELD'), holdReason: z.string().nullish(), postponedTo: z.iso.date().nullish() });
const What = z.discriminatedUnion('type', [Notified, Paid, Failed, Held]);
/** 파트너 웹훅이 더 읽는 칸(ADR-0564). 옛 통지 사건에는 지급액과 이의 기한이 없어 웹훅을 만들지 않는다 */
const WebhookPart = z.object({ statementId: z.uuid(), pg: z.enum(['TOSS', 'PORTONE']), pgStore: z.enum(['STANDARD', 'ESCROW', 'ONSITE']).nullish() });
const WebhookWhat = z.discriminatedUnion('type', [
  z.object({ type: z.literal('STATEMENT_NOTIFIED'), payoutAmount: z.number().int(), disputeDueAt: z.iso.datetime({ offset: true }) }),
  z.object({ type: z.literal('PAYOUT_COMPLETED'), amount: z.number().int() }),
  z.object({ type: z.literal('PAYOUT_FAILED'), amount: z.number().int() }),
]);
/** 알림을 만드는 종류. 나머지와 앞으로 생길 종류는 읽고 지나간다 */
const NOTICE_TYPES: ReadonlySet<string> = new Set(['STATEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'PAYOUT_FAILED', 'PAYOUT_HELD']);

export type SettlementNoticeRecord =
  | { readonly kind: 'notice'; readonly notice: SettlementNotice; readonly webhook?: SettlementWebhook }
  | { readonly kind: 'skip'; readonly key: string }
  | { readonly kind: 'bad'; readonly key: string; readonly error: string };

/** 파트너에게 알릴 것. 알릴 것이 없는 보류면 undefined */
function whatOf(w: z.output<typeof What>): SettlementNotice['what'] | undefined {
  if (w.type === 'STATEMENT_NOTIFIED') return { type: w.type, reason: statementNoticeReasonOf(w.noticeReason, w.revision) };
  if (w.type !== 'PAYOUT_HELD') return w;
  if (w.postponedTo) return { type: 'PAYOUT_POSTPONED', payoutDate: w.postponedTo };
  const reason = PAYOUT_HOLD_REASONS.find((r) => r === w.holdReason);
  return reason && { type: 'PAYOUT_HELD', reason };
}

function parseJson(value: Buffer | null): unknown {
  if (value === null) return undefined;
  try {
    return JSON.parse(value.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

function webhookOf(raw: unknown): SettlementWebhook | undefined {
  const [common, statement, part, what] = [Common.safeParse(raw), Statement.safeParse(raw), WebhookPart.safeParse(raw), WebhookWhat.safeParse(raw)];
  if (!common.success || !statement.success || !part.success || !what.success) return undefined;
  const { statementId, pg, pgStore } = part.data;
  return { ...what.data, promoterId: common.data.promoterId, eventKey: common.data.eventKey, occurredAt: new Date(common.data.occurredAt), statementId, pg, ...(pgStore ? { pgStore } : {}), statement: statement.data };
}

export class SettlementNoticeHandler implements KeyedHandler<SettlementNoticeRecord> {
  constructor(
    private readonly sources: Pick<PartnerInboxSources, 'settlement'>,
    private readonly webhooks?: Pick<WebhookSources, 'settlement'>,
  ) {}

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
    const news = whatOf(what.data);
    if (!news) return { kind: 'skip', key: `skip:${position}` };
    const webhook = webhookOf(raw);
    if (news.type === 'PAYOUT_FAILED' && !webhook) return bad('지급 실패 사건의 꼴이 계약과 다르다');
    return { kind: 'notice', notice: { promoterId, eventKey, occurredAt: new Date(occurredAt), what: news, statement: statement.data }, ...(webhook ? { webhook } : {}) };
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
    // 알림함이 판매자와 회차를 확인한 뒤에 보낸다. 둘 다 같은 사건 키라 다시 해도 한 번이다
    if (r.webhook) await this.webhooks?.settlement(r.webhook);
  }
}
