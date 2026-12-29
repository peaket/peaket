// 팬 조회(SCR-066, F-06-5)의 identity 쪽 값. ops-svc만 읽는다.
// 가린 값은 여기서 만들고, 원문은 열람(unmask) 응답에만 싣는다. 계정 묶음은 대표 계정과 흡수 계정이다(IR-02).
export type FanAccountStatus = 'ACTIVE' | 'WITHDRAWAL_PENDING' | 'MERGED' | 'DELETED';
export type FanUnmaskField = 'NAME' | 'PHONE' | 'EMAIL';

export interface FanMergeEntry {
  readonly absorbedAccountId: string;
  readonly mergedAt: string;
}

/** ops-svc OpsFanDetail과 같은 칸. 원문 칸은 없다 */
export interface FanAccountView {
  readonly accountId: string;
  readonly memberCode: string;
  readonly nickname: string;
  readonly status: FanAccountStatus;
  /** MERGED일 때 대표 계정 */
  readonly mergedIntoAccountId: string | null;
  readonly nameMasked: string | null;
  readonly phoneMasked: string | null;
  readonly emailMasked: string | null;
  readonly identityVerifiedAt: string | null;
  readonly loginProviders: readonly string[];
  readonly mergeHistory: readonly FanMergeEntry[];
  /** 대표 계정과 흡수 계정. 대표가 먼저다 */
  readonly accountIds: readonly string[];
  /** 탈퇴·파기로 원문을 지운 계정이면 true. 열람은 410이다 */
  readonly retentionEnded: boolean;
}

/** 이름·전화·이메일로 찾은 계정 한 줄(가린 값만). 병합 이력·로그인 수단은 상세(FanAccountView)에서 읽는다 */
export type FanAccountHit = Pick<FanAccountView, 'accountId' | 'memberCode' | 'nickname' | 'status' | 'nameMasked' | 'phoneMasked' | 'emailMasked'>;

/** 찾는 값 하나. value는 searchTermOf가 저장 값과 견줄 꼴로 맞춘 글이다 */
export interface FanSearchTerm {
  readonly by: 'name' | 'phone' | 'email';
  readonly value: string;
}

export type FanUnmaskResult =
  | { readonly kind: 'unmasked'; readonly name: string | null; readonly phone: string | null; readonly email: string | null }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'retention-ended' };

export interface FanAccounts {
  /** 회원 코드로 찾는다. 없는 코드·모양이 틀린 코드는 undefined */
  find(memberCode: string): Promise<FanAccountView | undefined>;
  /** 계정 ID로 읽는다. 없는 계정은 undefined */
  get(accountId: string): Promise<FanAccountView | undefined>;
  /** 이름·전화·이메일 전체가 같은 팬 계정을 계정 ID 차례로 limit개까지 준다(일부만 맞는 찾기는 없다, ADR-0657) */
  search(term: FanSearchTerm, limit: number): Promise<readonly FanAccountHit[]>;
  /** 저장된 이름·휴대폰·이메일 원문. 주문 예매자 값은 purchase-svc 몫이다 */
  unmask(accountId: string, fields: readonly FanUnmaskField[]): Promise<FanUnmaskResult>;
}

export const FAN_STATUSES: readonly FanAccountStatus[] = ['ACTIVE', 'WITHDRAWAL_PENDING', 'MERGED', 'DELETED'];
export const UNMASK_FIELDS: readonly FanUnmaskField[] = ['NAME', 'PHONE', 'EMAIL'];

/** 한 번에 주는 계정 수의 상한. ops-svc가 20명 [가정]을 넘었는지 알려고 하나를 더 묻는다 */
export const SEARCH_LIMIT_MAX = 21;

/** 이름은 저장 값과 같은 식(앞뒤 빈칸 없이, NFC)으로 맞춘다 */
export const nameKeyOf = (value: string): string => value.trim().normalize('NFC');
export const phoneDigitsOf = (value: string): string => value.replace(/[^0-9]/g, '');
export const emailKeyOf = (value: string): string => value.trim().toLowerCase();

const lengthWithin = (value: string, min: number, max: number): boolean => {
  const length = [...value].length;
  return min <= length && length <= max;
};

/** 찾는 값은 정확히 하나다. 없거나 둘 이상이거나 길이가 맞지 않으면 undefined */
export function searchTermOf(raw: { readonly name: string; readonly phone: string; readonly email: string }): FanSearchTerm | undefined {
  const filled = (['name', 'phone', 'email'] as const).filter((by) => raw[by] !== '');
  const by = filled[0];
  if (by === undefined || filled.length > 1) return undefined;
  if (by === 'name') {
    const value = nameKeyOf(raw.name);
    return lengthWithin(value, 2, 60) ? { by, value } : undefined;
  }
  if (by === 'phone') {
    const value = phoneDigitsOf(raw.phone);
    return lengthWithin(value, 9, 11) ? { by, value } : undefined;
  }
  const value = emailKeyOf(raw.email);
  return lengthWithin(value, 3, 254) ? { by, value } : undefined;
}

/** 이름 가림: 첫 글자와 끝 글자만 남긴다(두 글자면 끝을 가린다). ops-svc fan-lookup과 같은 규칙 */
export function maskName(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const chars = [...value.trim()];
  if (chars.length === 0) return null;
  if (chars.length === 1) return '*';
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/** 휴대폰 번호 가림: 끝 네 자리만 남긴다 */
export function maskPhone(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length < 4) return '****';
  return `****${digits.slice(-4)}`;
}

/** 이메일 가림: 아이디 첫 글자만 남기고 도메인은 그대로 둔다. 가린 글자는 아이디 길이에 따라 별표 1~3개다.
 * @이 없거나 맨 앞이면 이름 가림 규칙으로 대신한다 */
export function maskEmail(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0) return maskName(value);
  const local = [...value.slice(0, at)];
  const domain = value.slice(at + 1);
  return `${local[0]}${'*'.repeat(Math.min(3, Math.max(1, local.length - 1)))}@${domain}`;
}

/** gRPC 응답의 fields는 NAME·PHONE·EMAIL만 받는다. 모르는 값이 있으면 undefined */
export function unmaskFieldsOf(raw: readonly unknown[]): readonly FanUnmaskField[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > UNMASK_FIELDS.length) return undefined;
  const seen = new Set<string>();
  const out: FanUnmaskField[] = [];
  for (const v of raw) {
    if (typeof v !== 'string' || !UNMASK_FIELDS.includes(v as FanUnmaskField) || seen.has(v)) return undefined;
    seen.add(v);
    out.push(v as FanUnmaskField);
  }
  return out;
}
