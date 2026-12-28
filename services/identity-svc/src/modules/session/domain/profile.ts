// 계정 설정의 프로필·선택 동의 규칙(openapi GET /v1/identity/profile, PUT /v1/identity/consents/{kind}, SCR-017 ④·⑦, FR-017, POL-019·023).
// 동의 종류와 고지 문안 판의 원천은 가입 마무리와 같다(domain/signup.ts). 휴대폰 번호는 원문을 내보내지 않고 가린 값만 만든다.
import type { ConsentKind } from './signup.js';

/** 따로 켜는 선택 동의(필수 동의는 철회 대신 탈퇴다, docs/data.md consent, openapi putIdentityConsent). CI_LINKAGE는 본인확인 전에 받는다(ADR-0550). 휴대폰 번호(PRIVACY_PHONE)는 필수라 여기 없다(ADR-0631) */
export const OPTIONAL_CONSENT_KINDS = ['MARKETING', 'MARKETING_USE', 'CI_LINKAGE'] as const;
export type OptionalConsentKind = (typeof OPTIONAL_CONSENT_KINDS)[number];

export const isOptionalConsentKind = (v: string): v is OptionalConsentKind => (OPTIONAL_CONSENT_KINDS as readonly string[]).includes(v);

/** 계정 설정이 보이는 동의(openapi IdentityConsent). HUMAN_CHECK는 띄울 때마다 묻는 기록이라 싣지 않는다(ADR-0590 결정 4) */
export type ProfileConsentKind = Exclude<ConsentKind, 'HUMAN_CHECK'>;

/** 동의 행을 프로필에 싣는 차례(가입 화면의 차례와 같다) */
export const CONSENT_KIND_ORDER: readonly ProfileConsentKind[] = ['TERMS', 'PRIVACY_REQUIRED', 'PRIVACY_PHONE', 'MARKETING', 'MARKETING_USE', 'CI_LINKAGE'];
const isProfileConsent = (c: ProfileConsent): c is ProfileConsent & { kind: ProfileConsentKind } => (CONSENT_KIND_ORDER as readonly ConsentKind[]).includes(c.kind);

/** 저장소가 읽은 동의 한 행(openapi IdentityConsent의 원천) */
export interface ProfileConsent {
  kind: ConsentKind;
  noticeVersion: string;
  channels: string | null;
  agreedAt: number;
}

/**
 * 종류마다 마지막 동의 하나만 남긴다. 새 판에 다시 동의하면 행이 늘어나므로(data.md consent.notice_version) 화면에는 그 종류의 지금 상태만 준다.
 * 같은 시각이면 판이 큰(늦은 문서의) 동의를 남긴다. 차례는 가입 화면과 같다
 */
export function currentConsents(rows: readonly ProfileConsent[]): (ProfileConsent & { kind: ProfileConsentKind })[] {
  const latest = new Map<ProfileConsentKind, ProfileConsent & { kind: ProfileConsentKind }>();
  for (const r of rows.filter(isProfileConsent)) {
    const cur = latest.get(r.kind);
    if (!cur || r.agreedAt > cur.agreedAt || (r.agreedAt === cur.agreedAt && r.noticeVersion > cur.noticeVersion)) latest.set(r.kind, r);
  }
  return [...latest.values()].sort((a, b) => CONSENT_KIND_ORDER.indexOf(a.kind) - CONSENT_KIND_ORDER.indexOf(b.kind));
}

/** account.phone·저장된 예매자 번호의 꼴(계약 IdentityProfileUpdateInput과 같다, 숫자만) */
const PHONE = /^(010[0-9]{8}|01[16789][0-9]{7,8})$/;

/**
 * 가린 연락처 [가정](openapi IdentityProfile.phoneMasked, 예 010-****-1234). 숫자만 남긴 국내 휴대폰 번호의 앞 3자리·뒤 4자리만 보이고
 * 가운데는 *로 채운다. 번호가 없거나 꼴이 다르면 null이다(꼴이 다른 값을 그대로 내보내지 않는다)
 */
export function maskPhone(raw: string | null): string | null {
  if (raw === null) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (!PHONE.test(digits)) return null;
  return `${digits.slice(0, 3)}-${'*'.repeat(digits.length - 7)}-${digits.slice(-4)}`;
}
