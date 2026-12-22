// 파트너 긴급 공지(ADR-0518)의 순수 규칙과 저장 포트: 판매자마다 넣을 알림 한 줄과 메일 한 통, 메일의 글.
// 정본: docs/features/notify.md §4.16·§4.17, docs/planning/03-policies-glossary.md POL-022. 보낸 사람과 역할은 받지도 싣지도 않는다.
import type { PartnerInboxEntry } from './partner-inbox.js';

export const URGENT_NOTICE_PHASES = ['OCCURRED', 'ONGOING', 'RESOLVED'] as const;
export type UrgentNoticePhase = (typeof URGENT_NOTICE_PHASES)[number];
export const URGENT_NOTICE_CHANNELS = ['CONSOLE_POPUP', 'EMAIL'] as const;
export type UrgentNoticeChannel = (typeof URGENT_NOTICE_CHANNELS)[number];
/** 글자(코드 포인트) 상한 [가정]. ops-svc의 표(partner_notice)와 같다 */
export const URGENT_NOTICE_TITLE_MAX = 40;
export const URGENT_NOTICE_BODY_MAX = 500;
/** 보낸 지 이만큼 [가정] 지나면 메일을 보내지 않는다(ADR-0518 결정 7) */
const MAIL_VALID_MS = 24 * 60 * 60 * 1000;

export interface UrgentNotice {
  readonly noticeId: string;
  readonly phase: UrgentNoticePhase;
  readonly title: string;
  readonly body: string;
  readonly channels: readonly UrgentNoticeChannel[];
  readonly sentAt: Date;
}

export interface UrgentNoticeMailVars {
  readonly phase: UrgentNoticePhase;
  readonly title: string;
  readonly body: string;
  /** ISO 8601 */
  readonly sentAt: string;
}

/** 받는 판매자마다 똑같이 넣는 것. 판매자 ID만 저장소가 채운다 */
export interface UrgentNoticeDelivery {
  readonly inbox: Omit<PartnerInboxEntry, 'promoterId'>;
  /** 이메일을 고르지 않았으면 null. 원장의 열쇠는 dedupKeyPrefix 뒤에 판매자 ID를 붙인 것이다 */
  readonly mail: { readonly dedupKeyPrefix: string; readonly vars: UrgentNoticeMailVars; readonly expiresAt: Date } | null;
}

/** 받는 판매자. 전체는 넣는 때 등록되어 있는 모든 판매자다 */
export type UrgentNoticeAudience = { readonly kind: 'ALL' } | { readonly kind: 'SELLER'; readonly promoterId: string };

export interface PartnerUrgentNoticeStore {
  /**
   * 받는 판매자 모두에게 한 트랜잭션으로 넣고 그 판매자 수를 준다. 이미 받은 판매자에게는 더 넣지 않지만 수에는 든다.
   * 하나라도 실패하면 아무에게도 남지 않는다
   */
  deliver(audience: UrgentNoticeAudience, delivery: UrgentNoticeDelivery, now: Date): Promise<number>;
}

export function urgentNoticeDelivery(n: UrgentNotice): UrgentNoticeDelivery {
  const hasEmail = n.channels.includes('EMAIL');
  return {
    inbox: {
      logicalKey: `urgent-notice:${n.noticeId}`,
      kind: 'URGENT_NOTICE',
      vars: { phase: n.phase, title: n.title, body: n.body, popup: n.channels.includes('CONSOLE_POPUP'), email: hasEmail },
      targetId: null,
      createdAt: n.sentAt,
    },
    mail: hasEmail
      ? {
          dedupKeyPrefix: `urgent-notice:${n.noticeId}:`,
          vars: { phase: n.phase, title: n.title, body: n.body, sentAt: n.sentAt.toISOString() },
          expiresAt: new Date(n.sentAt.getTime() + MAIL_VALID_MS),
        }
      : null,
  };
}

const PHASE_PREFIX: Readonly<Record<UrgentNoticePhase, string>> = { OCCURRED: '[발생]', ONGOING: '[진행]', RESOLVED: '[해결]' };
/** 줄바꿈과 다른 제어 문자. 메일 머리에 들어가면 머리 줄이 늘어난다 */
const HEADER_BREAKS = /[\p{Cc}\u2028\u2029]+/gu;
const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** '2026년 12월 23일(수) 00:30 KST' */
function kstStamp(at: Date): string {
  const p = Object.fromEntries(KST.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}년 ${p.month}월 ${p.day}일(${p.weekday}) ${p.hour}:${p.minute} KST`;
}

/** 글자만 있는 메일이다. 운영자가 쓴 제목·본문을 HTML로 그리지 않는다 */
export function urgentNoticeMessage(v: UrgentNoticeMailVars): { subject: string; body: string } {
  return {
    subject: `[PEAKET] ${PHASE_PREFIX[v.phase]} ${v.title.replace(HEADER_BREAKS, ' ')}`,
    body: `${v.body}\n\n보낸 시각: ${kstStamp(new Date(v.sentAt))}\n이 공지는 파트너 콘솔 알림함에서도 볼 수 있습니다.`,
  };
}
