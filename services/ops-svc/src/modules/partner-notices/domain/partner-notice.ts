// 파트너 긴급 공지 한 건의 순수 규칙(F-03-5 OPS-410, POL-022, ADR-0062, openapi PartnerNotice*).
// 1인 발송이고 템플릿 승인이 필요 없다. 대상은 전체 파트너(ALL) 또는 그 회차의 파트너(EVENT)다.
// 제목 40자·본문 500자 [가정], 말머리는 phase로 두고 화면이 '[발생]'·'[진행]'·'[해결]'을 앞에 붙인다.
// 팬 개인정보·개별 주문·봇 탐지 세부는 싣지 않는다(작성 안내로 지킨다).
export const PARTNER_NOTICE_TARGETS = ['ALL', 'EVENT'] as const;
export const PARTNER_NOTICE_PHASES = ['OCCURRED', 'ONGOING', 'RESOLVED'] as const;
export const PARTNER_NOTICE_CHANNELS = ['CONSOLE_POPUP', 'EMAIL'] as const;
/** PENDING은 아직 core-svc가 받았다고 답하지 않은 것, NOT_DELIVERED는 넘기지 못하고 끝난 것이다(ADR-0518 결정 1·8) */
export const PARTNER_NOTICE_DELIVERY_STATUSES = ['PENDING', 'DELIVERED', 'NOT_DELIVERED'] as const;
export const PARTNER_NOTICE_TITLE_MAX = 40;
export const PARTNER_NOTICE_BODY_MAX = 500;

export type PartnerNoticeTarget = (typeof PARTNER_NOTICE_TARGETS)[number];
export type PartnerNoticePhase = (typeof PARTNER_NOTICE_PHASES)[number];
export type PartnerNoticeChannel = (typeof PARTNER_NOTICE_CHANNELS)[number];

export type PartnerNoticeDeliveryStatus = (typeof PARTNER_NOTICE_DELIVERY_STATUSES)[number];

export interface PartnerNoticeRecord {
  readonly noticeId: string;
  readonly targetKind: PartnerNoticeTarget;
  /** EVENT면 core 회차 ID, ALL이면 null */
  readonly eventId: string | null;
  readonly phase: PartnerNoticePhase;
  readonly title: string;
  readonly body: string;
  readonly channels: readonly PartnerNoticeChannel[];
  readonly sentBy: string;
  readonly sentByRole: string;
  readonly sentAtMs: number;
  /** 받은 파트너사 수. core-svc가 받았다고 답하기 전에는 null */
  readonly recipientCount: number | null;
  readonly deliveryStatus: PartnerNoticeDeliveryStatus;
  /** 행 판. 지금은 1이고 고치기 경로가 없다 */
  readonly version: number;
  readonly idempotencyKey: string;
  /** 같은 키의 다른 본문을 가려내는 SHA-256(hex). 공개하지 않는다 */
  readonly requestHash: string;
  readonly createdAtMs: number;
}

export interface PartnerNoticeActor {
  readonly accountId: string;
  readonly role: string;
}

export interface PartnerNoticeView {
  readonly noticeId: string;
  readonly targetKind: PartnerNoticeTarget;
  readonly eventId: string | null;
  readonly phase: PartnerNoticePhase;
  readonly title: string;
  readonly body: string;
  readonly channels: readonly PartnerNoticeChannel[];
  readonly sentBy: { readonly adminAccountId: string; readonly displayName: null; readonly role: string };
  readonly sentAt: string;
  readonly recipientCount: number | null;
  readonly deliveryStatus: PartnerNoticeDeliveryStatus;
}

export const partnerNoticeView = (r: PartnerNoticeRecord): PartnerNoticeView => ({
  noticeId: r.noticeId,
  targetKind: r.targetKind,
  eventId: r.eventId,
  phase: r.phase,
  title: r.title,
  body: r.body,
  channels: [...r.channels],
  sentBy: { adminAccountId: r.sentBy, displayName: null, role: r.sentByRole },
  sentAt: new Date(r.sentAtMs).toISOString(),
  recipientCount: r.recipientCount,
  deliveryStatus: r.deliveryStatus,
});

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const SEGMENTER = new Intl.Segmenter('ko', { granularity: 'grapheme' });

export function normalizePartnerNoticeText(raw: string): string {
  return raw.normalize('NFC').replace(CONTROL, '');
}

export function graphemes(text: string): number {
  let n = 0;
  for (const _ of SEGMENTER.segment(text)) n += 1;
  return n;
}

export function normalizePartnerTitle(raw: string): string {
  const text = normalizePartnerNoticeText(raw).trim();
  const n = graphemes(text);
  if (n < 1 || n > PARTNER_NOTICE_TITLE_MAX) throw new Error('title-invalid');
  return text;
}

export function normalizePartnerBody(raw: string): string {
  const text = normalizePartnerNoticeText(raw).trim();
  const n = graphemes(text);
  if (n < 1 || n > PARTNER_NOTICE_BODY_MAX) throw new Error('body-invalid');
  return text;
}

/** 채널은 하나 이상이고 중복이 없어야 한다(openapi minItems 1, uniqueItems) */
export function normalizeChannels(raw: readonly string[]): PartnerNoticeChannel[] {
  const out: PartnerNoticeChannel[] = [];
  for (const ch of raw) {
    if (!(PARTNER_NOTICE_CHANNELS as readonly string[]).includes(ch)) throw new Error('channel-invalid');
    if (out.includes(ch as PartnerNoticeChannel)) throw new Error('channel-duplicate');
    out.push(ch as PartnerNoticeChannel);
  }
  if (out.length === 0) throw new Error('channel-required');
  return out;
}
