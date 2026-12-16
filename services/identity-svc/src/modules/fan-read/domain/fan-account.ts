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

export type FanUnmaskResult =
  | { readonly kind: 'unmasked'; readonly name: string | null; readonly phone: string | null; readonly email: string | null }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'retention-ended' };

export interface FanAccounts {
  /** 회원 코드로 찾는다. 없는 코드·모양이 틀린 코드는 undefined */
  find(memberCode: string): Promise<FanAccountView | undefined>;
  /** 계정 ID로 읽는다. 없는 계정은 undefined */
  get(accountId: string): Promise<FanAccountView | undefined>;
  /** 저장된 이름·휴대폰·이메일 원문. 주문 예매자 값은 purchase-svc 몫이다 */
  unmask(accountId: string, fields: readonly FanUnmaskField[]): Promise<FanUnmaskResult>;
}

export const FAN_STATUSES: readonly FanAccountStatus[] = ['ACTIVE', 'WITHDRAWAL_PENDING', 'MERGED', 'DELETED'];
export const UNMASK_FIELDS: readonly FanUnmaskField[] = ['NAME', 'PHONE', 'EMAIL'];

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
