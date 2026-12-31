// 파트너 알림의 종류마다 보일 글과 가는 곳(ADR-0509 결정 3, ADR-0517, ADR-0518, docs/features/notify.md §4.17).
// 서버는 종류와 값만 준다. 사유와 공연 이름, 긴급 공지의 제목·본문은 사람이 쓴 글이라 문자열로만 넘기고, 그리는 쪽이 글자로 그린다.
import type { PartnerNotification } from '@peaket/api-client/model';
import type { PartnerShellNotification, PartnerShellUrgentNotice } from '@peaket/ds/PartnerShell';
import { routes } from '@/shared/config/routes';
import { kstDayLong, kstStamp } from '@/shared/lib/kst';

interface NoticeText {
  title: string;
  /** 제목 아래에 시각 앞에 붙는 글 */
  details: readonly (string | undefined)[];
  href?: string;
}

type Vars = PartnerNotification['vars'];

const STATEMENT_TITLES: Readonly<Record<string, string>> = {
  REVISED: '정산서가 정정되었습니다',
  DISPUTE_DISMISSED: '정산 이의가 받아들여지지 않았습니다',
};

/** 알림이 가리키는 회차. 뒤에 붙는 알림 시각과 헷갈리지 않게 '회차'를 붙인다 */
const roundDetails = (vars: Vars) => [vars.productionTitle, vars.startsAt && `회차 ${kstStamp(vars.startsAt)}`];

function roundHref(tab: 'settlement' | 'cancellation' | 'staff' | 'reserved-seats', { vars, targetId }: PartnerNotification): Pick<NoticeText, 'href'> {
  if (targetId === null || vars.eventId === undefined) return {};
  return { href: routes.eventRound(encodeURIComponent(targetId), tab, encodeURIComponent(vars.eventId)) };
}

/** 정산서 하나를 가리키는 알림(통지·지급·지급 실패·보류). 상품 정산서는 회차 대신 한 주를 가리킨다 */
function statementText(title: string, n: PartnerNotification): NoticeText {
  const { vars } = n;
  if (vars.statementKind !== 'PRODUCT') return { title, details: roundDetails(vars), ...roundHref('settlement', n) };
  const week = vars.periodStart && vars.periodEnd && `${kstDayLong(vars.periodStart)}~${kstDayLong(vars.periodEnd)}`;
  return { title, details: [week], href: routes.productSettlement() };
}

/** 보류한 까닭과 파트너가 할 일. 우리가 처리하는 까닭이면 기다리면 된다고 말한다 */
const HOLD_REASONS: Readonly<Record<string, string>> = {
  KYC: '결제사의 판매자 확인이 필요합니다',
  ACCOUNT_MISMATCH: '정산 계좌의 예금주를 확인해 주세요',
  BALANCE: '지급 준비 중이라 따로 하실 일은 없습니다',
  SALE_SUSPENDED: '판매가 중지된 공연이라 확인 중입니다',
  RECALCULATION: '정산서를 다시 계산하고 있습니다',
};

/** 첫 계좌 등록에는 지급 보류가 없다(ADR-0674) */
function payoutAccountText(vars: Vars): NoticeText {
  const isFirstAccount = vars.holdUntil !== undefined && vars.changedAt !== undefined && Date.parse(vars.holdUntil) <= Date.parse(vars.changedAt);
  return {
    title: isFirstAccount ? '정산 계좌가 등록되었습니다' : '정산 계좌가 바뀌었습니다',
    details: isFirstAccount ? ['직접 등록하지 않았다면 바로 알려 주세요'] : ['직접 바꾸지 않았다면 바로 알려 주세요', vars.holdUntil && `${kstStamp(vars.holdUntil)}까지 지급 보류`],
    href: routes.settingsPayout(),
  };
}

function payoutHeldText(n: PartnerNotification): NoticeText {
  const text = statementText('정산금 지급을 보류했습니다', n);
  const isAccountIssue = n.vars.reason === 'KYC' || n.vars.reason === 'ACCOUNT_MISMATCH';
  return { ...text, details: [HOLD_REASONS[n.vars.reason ?? ''], ...text.details], ...(isAccountIssue ? { href: routes.settingsPayout() } : {}) };
}

function cancellationText(n: PartnerNotification): NoticeText {
  const { vars } = n;
  const isPostpone = vars.requestKind === 'POSTPONE';
  const what = isPostpone ? '회차 연기' : '회차 취소';
  const href = roundHref('cancellation', n);
  if (vars.result !== 'CONFIRMED') return { title: `${what} 요청이 반려되었습니다`, details: [...roundDetails(vars), vars.reason && `사유: ${vars.reason}`], ...href };
  // 연기가 확정되면 회차의 시각도 새 시각으로 바뀐다. 옛 시각이 실려 와도 새 시작만 보인다(ADR-0517)
  const details = isPostpone ? [vars.productionTitle, vars.newStartsAt && `새 시작 ${kstStamp(vars.newStartsAt)}`] : roundDetails(vars);
  return { title: `${what}가 확정되었습니다`, details, ...href };
}

const TAKEDOWN_BASES: Readonly<Record<string, string>> = { LEGAL_REPORT: '법 위반 신고', RIGHTS: '권리 침해', POLICY: '운영 기준 위반' };

/** 운영자가 공연 그림 한 장을 내렸거나 되돌렸다(ADR-0582) */
function imageText({ kind, vars, targetId }: PartnerNotification): NoticeText {
  const what = vars.imageKind === 'POSTER' ? '포스터' : '상세 이미지';
  const restored = kind === 'PRODUCTION_IMAGE_RESTORED';
  const basis = restored ? undefined : TAKEDOWN_BASES[vars.basis ?? ''];
  return {
    title: restored ? `${what}가 다시 공개되었습니다` : `운영팀이 ${what}를 내렸습니다`,
    details: [vars.productionTitle, basis, vars.reason && `사유: ${vars.reason}`],
    ...(targetId === null ? {} : { href: routes.event(encodeURIComponent(targetId)) }),
  };
}

const URGENT_PHASES: Readonly<Record<string, string>> = { OCCURRED: '[발생]', ONGOING: '[진행]', RESOLVED: '[해결]' };
const urgentTitle = (vars: Vars): string => [URGENT_PHASES[vars.phase ?? ''], vars.title ?? '긴급 공지'].filter(Boolean).join(' ');

/** 긴급 공지 알림을 팝업에 보일 글로 바꾼다 */
export const urgentPopupOf = ({ vars, createdAt }: PartnerNotification): PartnerShellUrgentNotice => ({
  title: urgentTitle(vars),
  body: vars.body ?? '',
  meta: `PEAKET 운영자 · ${kstStamp(createdAt)}`,
  isEmailed: vars.email === true,
});

function textOf(n: PartnerNotification): NoticeText {
  const { kind, vars, targetId } = n;
  switch (kind) {
    case 'SALE_REVIEW_APPROVED':
      return {
        title: vars.reapproval ? '변경한 내용이 승인되었습니다' : '판매가 승인되었습니다',
        details: [vars.productionTitle],
        ...(targetId === null ? {} : { href: routes.event(encodeURIComponent(targetId)) }),
      };
    case 'SALE_REVIEW_REJECTED':
      return {
        title: vars.reapproval ? '변경 승인이 반려되었습니다' : '판매 승인이 반려되었습니다',
        details: [vars.productionTitle, vars.reason && `사유: ${vars.reason}`],
        ...(targetId === null ? {} : { href: routes.eventSaleReview(encodeURIComponent(targetId)) }),
      };
    case 'SELLER_CHANGE_DECIDED':
      return { title: vars.result === 'APPROVED' ? '판매자 정보 변경이 반영되었습니다' : '판매자 정보 변경이 반려되었습니다', details: [], href: routes.settingsSeller() };
    case 'WEBHOOK_DELIVERY_FAILED':
      return { title: '웹훅을 받지 못한 건이 있습니다', details: [vars.date && `${kstDayLong(vars.date)} 실패`], href: routes.settingsWebhooks() };
    case 'WEBHOOK_DISABLED':
      return { title: '계속 실패해 웹훅 보내기를 멈췄습니다', details: [], href: routes.settingsWebhooks() };
    case 'PAYOUT_POSTPONED':
      return { title: '정산 지급일이 바뀌었습니다', details: [vars.payoutDate && `새 지급일 ${kstDayLong(vars.payoutDate)}`], href: routes.settingsPayout() };
    case 'SETTLEMENT_NOTIFIED':
      return statementText(STATEMENT_TITLES[vars.reason ?? ''] ?? '정산서가 나왔습니다', n);
    case 'PAYOUT_COMPLETED':
      return statementText('정산금이 지급되었습니다', n);
    case 'PAYOUT_FAILED':
      return statementText('정산금을 보내지 못했습니다', n);
    case 'PAYOUT_HELD':
      return payoutHeldText(n);
    case 'PAYOUT_ACCOUNT_CHANGED':
      return payoutAccountText(vars);
    case 'MERCH_RETURN_REQUESTED':
      return { title: '반품 요청이 들어왔습니다', details: [vars.orderNumber && `주문 ${vars.orderNumber}`], href: routes.productOrders() };
    case 'EVENT_CANCELLATION_DECIDED':
      return cancellationText(n);
    case 'PRODUCTION_IMAGE_TAKEN_DOWN':
    case 'PRODUCTION_IMAGE_RESTORED':
      return imageText(n);
    case 'EVENT_OPEN_DELAYED':
      return {
        title: '예매 오픈이 미뤄졌습니다',
        details: [...roundDetails(vars), vars.openAt && `새 오픈 ${kstStamp(vars.openAt)}`, vars.reason && `사유: ${vars.reason}`],
        ...(targetId === null ? {} : { href: routes.event(encodeURIComponent(targetId)) }),
      };
    case 'EXTRA_OPEN_CANCELLED':
      return {
        title: 'PEAKET이 추가 오픈을 취소했습니다',
        details: [...roundDetails(vars), vars.openAt && `취소된 시각 ${kstStamp(vars.openAt)}`, vars.reason && `사유: ${vars.reason}`, '빼 둔 좌석의 풀 시각을 지워 주세요'],
        // 풀 시각을 지우는 단추가 있는 화면이다. 옛 알림에는 회차가 없어 공연의 유보석 화면만 연다
        ...(targetId === null ? {} : { href: routes.eventTab(encodeURIComponent(targetId), 'reserved-seats') }),
        ...roundHref('reserved-seats', n),
      };
    case 'BOX_OFFICE_UNSETTLED':
      return { title: '매표소에 끝나지 않은 판매가 있습니다', details: [...roundDetails(vars), 'PEAKET이 결제사에 확인해 마무리합니다'], ...roundHref('staff', n) };
    case 'URGENT_NOTICE':
      return { title: urgentTitle(vars), details: [vars.body] };
    default:
      // 이 화면보다 새 서버가 보낸 종류다. 건너뛰지 않고 온 것만 알린다
      return { title: '새 알림이 있습니다', details: [] };
  }
}

export function shellNoticeOf(n: PartnerNotification): PartnerShellNotification {
  const { title, details, href } = textOf(n);
  return {
    id: n.notificationId,
    title,
    meta: [...details, kstStamp(n.createdAt)].filter(Boolean).join(' · '),
    unread: n.readAt === null,
    ...(href === undefined ? {} : { href }),
  };
}
