// 휴대폰 본인확인 건의 규칙(docs/features/identity.md §5 '본인확인 시험 어댑터와 첫 구현', FR-002, POL-001, ADR-0006·0063).
// 본인확인기관이 돌려주는 연계정보(CI, 같은 사람을 가리키는 값)와 pid(사람별 식별 값)를 계정에 묶는 판정을 담는다.
// 저장소·프레임워크를 모르는 순수 함수와 상수만 둔다.

// CONTACT: 가입·재확인·번호 바꾸기·주문서의 [휴대폰 인증]. 본인확인과 같이 판정하고, 유효기간(1년)을 새로 시작하며(ADR-0631), 이 계정의 것으로 끝나면 기관이 준 번호를 계정 연락처로 저장한다(ADR-0503)
export const PURPOSES = ['FIRST', 'REVERIFY', 'MINOR_CONTRACT', 'CONTACT'] as const;
export type Purpose = (typeof PURPOSES)[number];
/** 부스 대조는 전용 시작 경로(POST /v1/identity/booth-reverifications)로만 만든다(openapi, F-05-12). */
export type AttemptPurpose = Purpose | 'BOOTH';

/**
 * PROVIDER_DOWN은 결과 경로에서 기관·연계정보 키(KMS) 장애를 만난 건이다(그 건은 마치고, [다시 시도]는 새 건으로 한다).
 * UNDER_14는 결과가 만 14세 미만인 건이다(연계정보를 저장하지 않고 계정 정리를 시작한다, identity §5 '키 판·만 14세…')
 */
export const ATTEMPT_STATUSES = ['PENDING', 'VERIFIED', 'CANCELLED', 'FAILED', 'DUPLICATE_ACCOUNT', 'PROVIDER_DOWN', 'UNDER_14'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

/** 시작 뒤 결과를 받는 시간 10분 [가정], 확정한 결과를 조회하는 시간 1일 [가정](docs/data.md verification_attempt) */
export const ATTEMPT_TTL_MS = 10 * 60_000;
export const RESULT_TTL_MS = 24 * 3_600_000;

/** 구매 권한(identity §3 액세스 토큰 scope) */
export const TICKET_BUY_SCOPE = 'ticket:buy';

/** 유효기간이 끝나기 전에 미리 알리는 날 수 [가정](ADR-0631 결정 6) */
const RENEWAL_LEAD_MS = 30 * 86_400_000;

/** 본인확인의 유효기간이 끝나는 시각. 번호를 확인한 적이 없으면 null이고 끝난 것으로 본다(ADR-0631 결정 3) */
export const verificationExpiresAt = (contactVerifiedAt: number | null): number | null => (contactVerifiedAt === null ? null : plusOneYear(contactVerifiedAt));

/** 다시 본인확인하라고 알릴 때인가(30일 안에 끝나거나 이미 끝났다) */
export const renewalDue = (contactVerifiedAt: number, now: number): boolean => plusOneYear(contactVerifiedAt) <= now + RENEWAL_LEAD_MS;

/** 정비가 목록을 좁히는 시각: 이보다 뒤에 확인했으면 알릴 때가 아니다. 윤년 하루를 넉넉히 두고 마지막 판단은 renewalDue가 한다 */
export const renewalScanBefore = (now: number): number => now + RENEWAL_LEAD_MS - 365 * 86_400_000;

export interface Attempt {
  id: string;
  accountId: string;
  /** 시작한 세션(고위험 재인증의 재통과 확인, identity §5). 예전 건은 없다 */
  sessionId: string | null;
  purpose: AttemptPurpose;
  /** 부스 대조(BOOTH)만: 대조할 티켓 ID(ticket 논리 DB라 외래키 없음) */
  ticketId?: string | null;
  next: string;
  status: AttemptStatus;
  expiresAt: number;
  createdAt: number;
  completedAt: number | null;
}

/** 결과를 받을 수 있는가(시작한 계정이고, 처리 중이면 10분 안, 확정했으면 같은 결과를 1일 안에만 다시 준다) */
export const acceptsResult = (a: Attempt, accountId: string, now: number): boolean =>
  a.accountId === accountId && (a.completedAt === null ? now <= a.expiresAt : now <= a.completedAt + RESULT_TTL_MS);

/**
 * 조회할 수 있는가(시작한 계정이고, 처리 중이면 10분 안, 확정했으면 1일 안).
 * acceptsResult와 같은 시간 창을 보지만, 이쪽은 결과를 쓰는 길이 아니라 화면이 상태를 읽는 길이다(뜻이 달라 따로 둔다)
 */
export const visible = (a: Attempt, accountId: string, now: number): boolean =>
  a.accountId === accountId && (a.completedAt === null ? now <= a.expiresAt : now <= a.completedAt + RESULT_TTL_MS);

/** 같은 연계정보 HMAC이 이미 다른 계정에 묶였다(저장소의 UNIQUE가 늦은 쪽을 막았을 때) */
export class CiAlreadyLinked extends Error {
  constructor() {
    super('같은 연계정보 HMAC이 이미 다른 계정에 있다');
    this.name = 'CiAlreadyLinked';
  }
}

/** 본인확인기관을 쓸 수 없다(계약 전 운영 쪽 환경, 기관 장애). 유스케이스가 503 PROVIDER_DOWN으로 바꾼다 */
export class ProviderUnavailable extends Error {
  constructor() {
    super('본인확인기관을 쓸 수 없다');
    this.name = 'ProviderUnavailable';
  }
}

/** 같은 계정의 건 둘이 동시에 처음 본인확인을 저장하려 했다(늦은 쪽은 판정을 한 번 다시 한다) */
export class VerificationRaced extends Error {
  constructor() {
    super('같은 계정의 본인확인이 동시에 저장됐다');
    this.name = 'VerificationRaced';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAttemptId = (v: string): boolean => UUID.test(v);

/** 연계정보·pid HMAC 키(KMS)를 쓸 수 없다(무응답·한도). 유스케이스가 기관 장애와 같게 PROVIDER_DOWN으로 마친다 */
export class KeyServiceUnavailable extends Error {
  constructor(detail: string) {
    super(`연계정보 키를 쓸 수 없다: ${detail}`);
    this.name = 'KeyServiceUnavailable';
  }
}

/** 만 14세 미만은 정리한다(ADR-0062) */
export const MIN_AGE = 14;
/** 연계정보 처리 기록 보존 끝: 처리한 날의 달력 1년 뒤(identity §5 법적 안전조치의 1년 이상, 윤년에도 1년 이상, 새 맥락 리뷰 L2) */
export function plusOneYear(ms: number): number {
  const d = new Date(ms);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.getTime();
}
const BIRTH = /^(\d{4})-(\d{2})-(\d{2})$/;
const KST_OFFSET_MS = 9 * 3_600_000;

/**
 * 생년월일(YYYY-MM-DD)로 now의 KST(아시아/서울) 날짜 기준 만 나이. 있을 수 없는 날(달력에 없는 날, 1900년 전, 오늘 뒤)이면 null.
 * 생년월일은 계산에만 쓰고 남기지 않는다(POL-023)
 */
export function ageOnKst(birth: string | undefined, now: number): number | null {
  const m = birth === undefined ? null : BIRTH.exec(birth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 1900) return null;
  const today = new Date(now + KST_OFFSET_MS);
  const [ty, tm, td] = [today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()];
  if (y > ty || (y === ty && (mo > tm || (mo === tm && d > td)))) return null;
  return ty - y - (tm < mo || (tm === mo && td < d) ? 1 : 0);
}
