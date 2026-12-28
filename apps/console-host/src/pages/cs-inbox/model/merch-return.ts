// SCR-045 굿즈 반품 건(판매자가 거절한 반품·도착 확인이 늦은 반품·기한을 넘긴 환급)의 화면 값과 판단(ADR-0628, POL-016 §1.4, openapi CsCaseMerchReturn).
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다(CaseView는 타입만 가져온다).
import type { CaseView } from './live';

export type ReturnDecision = 'ACCEPT' | 'DENY';

/** 판매자의 거절, 늦은 도착 확인, 기한을 넘긴 환급 */
const KINDS: ReadonlySet<string> = new Set(['DISPUTE', 'RETURN_DELAYED', 'COMPENSATION_PENDING']);

type CaseKind = Pick<CaseView, 'kind' | 'category'>;
export const isMerchReturn = (c: CaseKind): boolean => c.category === 'MERCH_RETURN' && KINDS.has(c.kind);

/** 문의 기록·답변이 보는 종류. 굿즈 반품의 분쟁은 종류 이름만 같고 문의가 없다 */
export const inquiryKindOf = (c: CaseKind): string => (isMerchReturn(c) ? '' : c.kind);

export interface MerchReturnView {
  /** 읽지 못했으면 null */
  facts: { label: string; value: string }[] | null;
  rejection: { reason: string; evidence: string } | null;
  guide: string;
  decisions: readonly ReturnDecision[];
}

const REASONS: Readonly<Record<string, string>> = { CHANGE_OF_MIND: '단순 변심', DEFECT_OR_MISMATCH: '상품 이상·설명과 다름' };
const REJECTIONS: Readonly<Record<string, string>> = { DAMAGED_BY_BUYER: '구매자 책임의 훼손(전자상거래법 §17② 1호)', VALUE_LOST_BY_USE: '사용으로 가치가 크게 줄어듦(전자상거래법 §17② 2호)' };
const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : '—');
const won = (v: unknown): string => (typeof v === 'number' ? `${v.toLocaleString('ko-KR')}원` : '—');
const time = (v: unknown): string => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? KST.format(new Date(v)).replace(/\s+/g, ' ') : '—');

/** 기한 날짜(YYYY-MM-DD, KST)를 이 패널의 다른 시각과 같은 꼴로 */
const dayText = (v: unknown): string => {
  const [, month, day] = /^\d{4}-(\d{2})-(\d{2})$/.exec(text(v)) ?? [];
  return month && day ? `${Number(month)}. ${Number(day)}.까지` : '—';
};

function lateGuideOf(late: Record<string, unknown>): string {
  if (late.lateDays === 0) return '공휴일을 빼면 기한 안에 환급했습니다. 줄 지연배상금이 없으니 결과 메모를 적고 해결로 닫아 주세요.';
  const waited = late.waitedForAccount === true ? ' 구매자의 환급 계좌를 기다린 환급이니, 배상 대상인지 먼저 cs_lead에게 확인해 주세요.' : '';
  return `구매자에게 연락해 받을 계좌를 확인하고 지연배상금을 보낸 뒤, 보낸 날과 금액을 결과 메모에 적고 해결로 닫아 주세요. 계좌번호는 메모에 적지 않습니다.${waited}`;
}

/** 기한을 넘긴 환급의 줄 */
function lateFactsOf(v: unknown): { label: string; value: string }[] {
  if (!isRecord(v)) return [];
  return [
    { label: '환급한 금액', value: won(v.refundAmount) },
    { label: '판매자가 받은 때', value: time(v.receivedAt) },
    { label: '환급 기한', value: dayText(v.dueDate) },
    { label: '환급한 때', value: time(v.refundedAt) },
    { label: '늦은 날', value: typeof v.lateDays === 'number' ? `${v.lateDays}일` : '—' },
    { label: '지연배상금(연 15%)', value: won(v.interest) },
  ];
}

function guideOf(c: CaseKind, r: Record<string, unknown>, decisions: readonly ReturnDecision[]): string {
  if (c.kind === 'COMPENSATION_PENDING') return lateGuideOf(isRecord(r.lateRefund) ? r.lateRefund : {});
  if (decisions.length === 0) return '반품이 이미 처리됐습니다. 결과 메모를 적고 해결로 닫아 주세요.';
  if (c.kind === 'DISPUTE') return '판매자가 반품을 받지 못한다고 답했습니다. 근거와 구매자의 설명을 견주어 판단합니다. 3영업일 안에 진행 경과를, 10영업일 안에 결과를 알려야 합니다.';
  if (r.ticketLinked === true) return '부가 상품의 반품은 판매자가 아니라 CS가 확인합니다. 이용권이 표시대로 제공됐는지 보고 판단해 주세요.';
  return '반품을 요청한 지 7일이 지났는데 판매자가 도착을 확인하지 않았습니다. 판매자에게 확인을 요청하고, 기한을 넘기면 반품을 인정합니다.';
}

/** 굿즈 반품 건이 아니면 null */
export function merchReturnOf(raw: unknown, c: CaseKind & Pick<CaseView, 'status'>): MerchReturnView | null {
  if (!isMerchReturn(c)) return null;
  const r = isRecord(raw) && isRecord(raw.merchReturn) ? raw.merchReturn : null;
  if (!r) return { facts: null, rejection: null, guide: '', decisions: [] };
  const decisions = (Array.isArray(r.decisions) ? r.decisions : []).filter((d): d is ReturnDecision => d === 'ACCEPT' || d === 'DENY');
  const { rejection } = r;
  return {
    facts: [
      { label: '주문번호', value: text(r.orderNumber) },
      { label: '상품', value: `${text(r.productName)} ${typeof r.quantity === 'number' ? `${r.quantity}개` : ''}`.trim() },
      { label: '상품 금액', value: won(r.goodsAmount) },
      { label: '뺄 반품 배송비', value: won(r.returnFee) },
      { label: '반품 사유', value: REASONS[String(r.reason)] ?? '—' },
      { label: '요청한 때', value: time(r.requestedAt) },
      ...(c.kind === 'COMPENSATION_PENDING' ? lateFactsOf(r.lateRefund) : []),
    ],
    rejection: isRecord(rejection) ? { reason: REJECTIONS[String(rejection.reasonCode)] ?? '—', evidence: text(rejection.evidence) } : null,
    guide: c.status === 'RESOLVED' ? '' : guideOf(c, r, decisions),
    decisions,
  };
}

/** 판단이 남았거나 읽지 못해 알 수 없다. 이때는 일반 해결로 닫지 않는다(서버도 받지 않는다) */
export const needsDecision = (v: MerchReturnView): boolean => v.facts === null || v.decisions.length > 0;

export const DECISION_LABELS: Readonly<Record<ReturnDecision, string>> = { ACCEPT: '반품 인정', DENY: '거절 확정' };
/** 누르기 전에 보이는 결과 */
export const DECISION_EFFECTS: Readonly<Record<ReturnDecision, string>> = {
  ACCEPT: '인정하면 1분 안에 환급이 시작되고 되돌릴 수 없습니다. 이 건은 해결로 닫힙니다.',
  DENY: '거절을 확정하면 환급하지 않고, 구매자에게 결과를 알립니다. 이 건은 해결로 닫힙니다.',
};

/** 판단한 까닭 검사. 보낼 수 있으면 null */
export function decisionReasonIssue(reason: string): string | null {
  const n = [...reason.trim()].length;
  if (n === 0) return '판단한 까닭을 적어 주세요';
  return n > 1_000 ? '판단한 까닭은 1,000자까지입니다' : null;
}

/** 판단 실패의 글. reload면 다시 불러온 뒤 판단해야 한다 */
export function decisionErrorOf(e: unknown): { text: string; reload: boolean } {
  const status = isRecord(e) && typeof e.status === 'number' ? e.status : 0;
  const type = isRecord(e) && typeof e.type === 'string' ? (e.type.split('/').pop() ?? '') : '';
  if (status === 412 || status === 428) return { text: '다른 곳에서 이 건을 먼저 고쳤습니다. 다시 불러온 뒤 판단해 주세요.', reload: true };
  if (status === 409 && type === 'case-already-resolved') return { text: '이미 해결한 건입니다.', reload: true };
  if (status === 409) return { text: '반품의 상태가 바뀌어 이 판단을 할 수 없습니다. 다시 불러와 주세요.', reload: true };
  if (status === 403) return { text: '반품 판단은 CS 담당자가 합니다.', reload: false };
  if (status === 400) return { text: '판단한 까닭을 1~1,000자로 적어 주세요.', reload: false };
  return { text: '처리됐는지 확인하지 못했습니다. 같은 판단을 다시 눌러도 한 번만 처리됩니다.', reload: false };
}
