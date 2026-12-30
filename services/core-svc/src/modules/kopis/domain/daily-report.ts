// 공연예술통합전산망 하루치 보고 본문과 원장 대조 해시(ADR-0433 결정 3·8, docs/features/transfer-refund.md §2.4 '보내는 것'·'위험', 계획 docs/review/plans/F-07-16.md §3.3).
// 본문 모양은 연동 규격을 받기 전의 [가정]이다. 값은 이 파일의 직렬화 함수로만 만들고, 글 칸 상한을 넘으면 자르지 않고 거부한다(ASVS v5.0.0-1.2.3·1.3.3).
import { createHash } from 'node:crypto';

/** 그날 대사가 끝난 원장의 회차 하루치 합(결제사가 여럿이면 합친 값) */
export interface LedgerDayTotals {
  eventId: string;
  approvedCount: number;
  ticketCount: number;
  approvedAmount: number;
  refundedCount: number;
  refundedTicketCount: number;
  refundedAmount: number;
  /** 그날 만든 초대권과 끝난 초대권(ADR-0713). 돈이 없어 원장 숫자와 대조 해시에 넣지 않는다 */
  invitations?: { readonly issued: number; readonly ended: number };
}

export type LedgerNumbers = Omit<LedgerDayTotals, 'eventId' | 'invitations'>;

/** 10개 항목 가운데 공연 쪽 칸(core DB 공연 표, 계획 §3.5) */
export interface KopisEventFacts {
  eventId: string;
  title: string;
  genre: string;
  /** KST YYYY-MM-DD */
  periodStart: string;
  periodEnd: string;
  placeName: string;
  /** 회차 시작(ISO, UTC) */
  startsAt: string;
  ageRating: string | null;
  cast: readonly string[];
  producer: string | null;
  promoterName: string;
  tiers: readonly { readonly name: string; readonly price: number }[];
  notice: string | null;
}

export interface KopisDailyReport {
  reportDate: string;
  eventId: string;
  ledgerHash: string;
  /** 받는 쪽이 해시를 다시 셀 수 있게 원장 숫자 여섯을 그대로 싣는다(계획 '실패 확인' 빈칸 1) */
  ledger: LedgerNumbers;
  items: {
    title: string;
    genre: string;
    periodStart: string;
    periodEnd: string;
    placeName: string;
    startsAt: string;
    approvedAmount: number;
    refundedAmount: number;
    /** 무료 관객을 넣은 수 */
    audienceCount: number;
    /** 그 가운데 초대권 */
    freeAudienceCount: number;
    ageRating: string | null;
    cast: string[];
    producer: string | null;
    promoterName: string;
    tiers: { name: string; price: number }[];
    ticketSeller: string;
    notice: string | null;
  };
}

/** 해시 입력의 판. 연동 규격을 받아 입력이 바뀌면 v2로 올린다(ADR-0433 '되돌릴 조건') */
const HASH_VERSION = 'kopis-ledger-v1';
/** 입장권 판매처 [가정] */
export const KOPIS_TICKET_SELLER = 'PEAKET';
/** 글 칸 상한 [가정](계획 §3.3): 명칭 200·안내 1,000·이름 하나 100자 */
export const KOPIS_TITLE_MAX = 200;
export const KOPIS_NOTICE_MAX = 1_000;
export const KOPIS_NAME_MAX = 100;

/** 상한을 넘는 글처럼 보낼 수 없는 본문. 일은 그 회차를 REJECTED 실패로 남긴다 */
export class KopisReportRejected extends Error {
  readonly code = 'REJECTED' as const;
  constructor(readonly field: string) {
    super(`공연예술통합전산망 보고 칸 ${field}이(가) 상한을 넘거나 값이 틀렸다`);
    this.name = 'KopisReportRejected';
  }
}

/**
 * ADR-0433 결정 3: `kopis-ledger-v1`·보고 날짜·회차 ID·`승인건수|표수|승인금액|환급건수|환급표수|환급금액`을 이 차례로 \n으로 잇고
 * 끝에도 \n을 붙여 UTF-8 SHA-256 소문자 16진 64자
 */
export function ledgerHash(reportDate: string, t: LedgerDayTotals): string {
  const numbers = [t.approvedCount, t.ticketCount, t.approvedAmount, t.refundedCount, t.refundedTicketCount, t.refundedAmount].map((n) => String(n)).join('|');
  return createHash('sha256').update(`${HASH_VERSION}\n${reportDate}\n${t.eventId}\n${numbers}\n`, 'utf8').digest('hex');
}

/** 한 회차 하루치 본문(10개 항목). 글 칸이 상한을 넘거나 원장 숫자가 0 이상 정수가 아니면 KopisReportRejected를 던진다 */
export function buildDailyReport(reportDate: string, t: LedgerDayTotals, f: KopisEventFacts): KopisDailyReport {
  const ledger: LedgerNumbers = {
    approvedCount: t.approvedCount,
    ticketCount: t.ticketCount,
    approvedAmount: t.approvedAmount,
    refundedCount: t.refundedCount,
    refundedTicketCount: t.refundedTicketCount,
    refundedAmount: t.refundedAmount,
  };
  for (const [field, n] of Object.entries(ledger)) if (!(Number.isSafeInteger(n) && n >= 0)) throw new KopisReportRejected(`ledger.${field}`);
  const freeAudienceCount = (t.invitations?.issued ?? 0) - (t.invitations?.ended ?? 0);
  return {
    reportDate,
    eventId: t.eventId,
    ledgerHash: ledgerHash(reportDate, t),
    ledger,
    items: {
      title: bounded('title', f.title, KOPIS_TITLE_MAX),
      genre: bounded('genre', f.genre, KOPIS_NAME_MAX),
      periodStart: f.periodStart,
      periodEnd: f.periodEnd,
      placeName: bounded('placeName', f.placeName, KOPIS_NAME_MAX),
      startsAt: f.startsAt,
      approvedAmount: t.approvedAmount,
      refundedAmount: t.refundedAmount,
      // 그날 표 수에서 그날 환급한 표 수를 뺀 값(계획 §3.3)에 초대권을 더한다
      audienceCount: t.ticketCount - t.refundedTicketCount + freeAudienceCount,
      freeAudienceCount,
      ageRating: optional('ageRating', f.ageRating, KOPIS_NAME_MAX),
      cast: f.cast.map((name, i) => bounded(`cast[${i}]`, name, KOPIS_NAME_MAX)),
      producer: optional('producer', f.producer, KOPIS_NAME_MAX),
      promoterName: bounded('promoterName', f.promoterName, KOPIS_NAME_MAX),
      tiers: f.tiers.map((tier, i) => ({ name: bounded(`tiers[${i}].name`, tier.name, KOPIS_NAME_MAX), price: tier.price })),
      ticketSeller: KOPIS_TICKET_SELLER,
      notice: optional('notice', f.notice, KOPIS_NOTICE_MAX),
    },
  };
}

/** 글자 수(코드 포인트)로 상한을 본다. 넘으면 자르지 않고 거부한다 */
function bounded(field: string, value: string, max: number): string {
  if ([...value].length > max) throw new KopisReportRejected(field);
  return value;
}

function optional(field: string, value: string | null, max: number): string | null {
  return value === null ? null : bounded(field, value, max);
}
