// SCR-017 계정 설정 ⑦ 프로필·① 본인확인·④ 선택 동의의 화면 규칙(openapi GET /v1/identity/profile,
// PUT·DELETE /v1/identity/consents/{kind}, docs/features/identity.md §8 '계정 설정', FR-017, POL-019·023).
// 화면 부품(.tsx)은 node로 그리지 못하므로, 매핑·마스킹·동의 저장 상태는 이 순수 모듈에 두고 model/profile.test.mjs가 본다.
// 서버가 준 값을 그대로 믿지 않는다: 휴대폰은 가린 값만 그리고(원문이 와도 한 번 더 가린다), 없는 값은 '—'다.
// 동의는 켜기(PUT)와 끄기(DELETE)가 있고, 같은 판의 동의를 다시 보내면 서버가 200으로 답한다(멱등). 그 200도 성공이다.

/** 계약 값이 비었을 때 화면에 쓰는 글자 */
export const MISSING = '—';

/** 계약 IdentityProfile의 화면이 쓰는 칸만. api-client 생성 형식과 같은 모양이다 */
export interface IdentityProfileLike {
  nickname?: string | null;
  memberCode?: string | null;
  verified?: boolean;
  verifiedAt?: string | null;
  phoneMasked?: string | null;
  savedBookerName?: string | null;
  savedBookerPhone?: string | null;
  consents?: readonly IdentityConsentLike[];
}

/** 계약 IdentityConsent에서 화면이 아는 칸 */
export interface IdentityConsentLike {
  kind?: string;
  noticeVersion?: string;
  channels?: string | null;
  agreedAt?: string;
}

/** 화면이 그리는 프로필 값. 빈 값은 MISSING('—')이다 */
export interface ProfileView {
  nickname: string;
  /** 양도받을 때 보내는 분에게 알려 주는 코드 */
  memberCode: string;
  verified: boolean;
  /** 본인확인 일(한국 날짜 YYYY-MM-DD) */
  verifiedAt: string;
  /** 가운데를 가린 연락처 */
  phoneMasked: string;
  /** 저장된 예매자 성명 */
  savedBookerName: string;
  /** 저장된 예매자 휴대폰 번호(화면 표기용 하이픈) */
  savedBookerPhone: string;
}

/** 읽기 전·실패했을 때의 자리. 모든 값이 MISSING이라 화면이 빈칸을 그리지 않는다 */
export const EMPTY_PROFILE: ProfileView = {
  nickname: MISSING,
  memberCode: MISSING,
  verified: false,
  verifiedAt: MISSING,
  phoneMasked: MISSING,
  savedBookerName: MISSING,
  savedBookerPhone: MISSING,
};

const KST_MS = 9 * 3_600_000;

/** 글자 값의 앞뒤 빈칸을 지우고, 비었으면 '—'로 바꾼다 */
function textOf(v: string | null | undefined): string {
  const t = (v ?? '').trim();
  return t === '' ? MISSING : t;
}

/**
 * 휴대폰 번호를 가린다. 서버는 계약대로 `010-****-1234`를 주지만, 원문 숫자가 와도 화면에 그대로 두지 않는다.
 * 이미 가린 값(별표가 있음)은 그대로 둔다(모양을 바꾸면 서버 표기와 달라진다).
 */
export function maskPhone(v: string | null | undefined): string {
  const raw = (v ?? '').trim();
  if (raw === '') return MISSING;
  if (raw.includes('*')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (/^01[016789]/.test(digits)) {
    if (digits.length === 11) return `${digits.slice(0, 3)}-****-${digits.slice(7)}`;
    if (digits.length === 10) return `${digits.slice(0, 3)}-***-${digits.slice(6)}`;
  }
  return raw;
}

/** 저장된 예매자 번호처럼 화면에 보여 줄 번호를 하이픈으로 나눈다(가리지 않는다. 내가 저장한 내 값이다) */
export function formatPhone(v: string | null | undefined): string {
  const digits = (v ?? '').replace(/\D/g, '');
  if (digits === '') return MISSING;
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
}

/** 본인확인 일시(ISO)를 한국 날짜 YYYY-MM-DD로. 없거나 틀리면 '—' */
export function formatVerifiedAt(iso: string | null | undefined): string {
  if (!iso) return MISSING;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return MISSING;
  const k = new Date(t + KST_MS);
  const mm = String(k.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(k.getUTCDate()).padStart(2, '0');
  return `${k.getUTCFullYear()}-${mm}-${dd}`;
}

/** 프로필 응답 → 화면 값. 없는 값은 '—', 휴대폰은 가린 값만, 본인확인 전에는 인증한 날도 '—' */
export function profileView(p: IdentityProfileLike): ProfileView {
  const verified = p.verified === true;
  return {
    nickname: textOf(p.nickname),
    memberCode: textOf(p.memberCode),
    verified,
    verifiedAt: verified ? formatVerifiedAt(p.verifiedAt) : MISSING,
    phoneMasked: maskPhone(p.phoneMasked),
    savedBookerName: textOf(p.savedBookerName),
    savedBookerPhone: formatPhone(p.savedBookerPhone),
  };
}

/** 저장된 예매자 정보 줄('성명 · 번호', 둘 다 없으면 '—') */
export function savedBookerText(p: ProfileView): string {
  const name = p.savedBookerName === MISSING ? '' : p.savedBookerName;
  const phone = p.savedBookerPhone === MISSING ? '' : p.savedBookerPhone;
  return [name, phone].filter(Boolean).join(' · ') || MISSING;
}

/** 아바타 첫 글자(닉네임이 없으면 '—'). 이모지는 한 글자로 센다 */
export function avatarText(nickname: string): string {
  const name = nickname.trim();
  if (name === '' || name === MISSING) return MISSING;
  const first = new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(name)[Symbol.iterator]().next();
  return first.done ? MISSING : first.value.segment;
}

// ── ④ 선택 동의(광고성 정보 수신·개인정보의 홍보 이용·휴대폰 번호 수집, ADR-0550) ──

export type OptionalConsentKind = 'MARKETING' | 'MARKETING_USE' | 'PRIVACY_PHONE' | 'CI_LINKAGE';
export type ConsentValues = Record<OptionalConsentKind, boolean>;

export interface ConsentError {
  kind: OptionalConsentKind;
  text: string;
  /** 5xx에서만 보이는 문의 번호 */
  traceId?: string;
}

/** 선택 동의 칸의 화면 상태. saving은 지금 저장 중인 종류다(연타 방지) */
export interface ConsentBoard {
  values: ConsentValues;
  saving: OptionalConsentKind | null;
  error: ConsentError | null;
}

export const EMPTY_CONSENTS: ConsentBoard = {
  values: { MARKETING: false, MARKETING_USE: false, PRIVACY_PHONE: false, CI_LINKAGE: false },
  saving: null,
  error: null,
};

/** 프로필의 동의 목록 → 켜짐/꺼짐. 필수 동의(TERMS·PRIVACY_REQUIRED)는 선택 칸이 아니라 무시한다 */
export function consentBoardFrom(consents: readonly IdentityConsentLike[] | undefined): ConsentBoard {
  const values = { ...EMPTY_CONSENTS.values };
  for (const c of consents ?? []) {
    if (c.kind === 'MARKETING' || c.kind === 'MARKETING_USE' || c.kind === 'PRIVACY_PHONE' || c.kind === 'CI_LINKAGE') values[c.kind] = true;
  }
  return { values, saving: null, error: null };
}

/** 누른 값을 먼저 화면에 반영하고(낙관적 갱신) 그 종류를 저장 중으로 표시한다. 다른 종류가 저장 중이면 무시한다(연타) */
export function withConsentStart(b: ConsentBoard, kind: OptionalConsentKind, next: boolean): ConsentBoard {
  if (b.saving !== null) return b;
  return { values: { ...b.values, [kind]: next }, saving: kind, error: null };
}

/**
 * 저장 성공. 서버가 같은 판의 동의를 다시 받아 200을 준 경우(멱등)에도 그대로 성공이다.
 * 이미 성공한 뒤 같은 답이 한 번 더 와도 화면은 같다.
 */
export function withConsentSuccess(b: ConsentBoard, kind: OptionalConsentKind): ConsentBoard {
  return b.saving === kind ? { ...b, saving: null } : b;
}

/** 저장 실패: 낙관적으로 바꿨던 값을 되돌리고 그 종류의 오류를 남긴다(다른 종류의 오류는 지우지 않는다) */
export function withConsentFailure(b: ConsentBoard, kind: OptionalConsentKind, previous: boolean, text: string, traceId?: string): ConsentBoard {
  return {
    values: { ...b.values, [kind]: previous },
    saving: b.saving === kind ? null : b.saving,
    error: { kind, text, ...(traceId ? { traceId } : {}) },
  };
}

/** 저장됨으로 보는 응답: 켜기 200(새 동의·같은 판 다시 보냄), 끄기 204(없어도 204다) */
export function isConsentSaved(status: number): boolean {
  return status === 200 || status === 204;
}

/** 계정 설정의 실패 갈래. 401은 로그인, 5xx는 문의 번호(traceId)와 함께 다시 시도 안내다 */
export type SettingsFailure = { kind: 'login' } | { kind: 'error'; text: string; traceId?: string };

const statusOf = (e: unknown): number => {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : 0;
};

const traceOf = (e: unknown): string | undefined => {
  const t = (e as { traceId?: unknown } | null)?.traceId;
  return typeof t === 'string' && t !== '' ? t : undefined;
};

const failureOf = (e: unknown, text: string): SettingsFailure => {
  const status = statusOf(e);
  if (status === 401) return { kind: 'login' };
  const traceId = status >= 500 ? traceOf(e) : undefined;
  return { kind: 'error', text, ...(traceId ? { traceId } : {}) };
};

/** 프로필 읽기 실패. 서버 title·detail은 옮기지 않고 5xx의 문의 번호만 싣는다(G3, docs/frontend.md §4.1) */
export function loadFailure(e: unknown): SettingsFailure {
  return failureOf(e, '계정 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요');
}

/** 선택 동의 저장 실패. 429는 잠시 뒤, 그 밖은 일반 저장 실패 문구다 */
export function consentFailure(e: unknown): SettingsFailure {
  const status = statusOf(e);
  return failureOf(e, status === 429 ? '요청이 너무 잦습니다. 잠시 뒤 다시 시도해 주세요' : '설정을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
}

/** 프로필 고치기에서 보내는 칸(openapi IdentityProfileUpdateInput). null은 지우기다. 연락처는 본인확인으로만 바꾼다(ADR-0591) */
export interface ProfileUpdate {
  nickname?: string;
  savedBookerName?: string | null;
  savedBookerPhone?: string | null;
}

const PROFILE_SAVE_TEXT: Readonly<Record<string, string>> = {
  'nickname-invalid': '닉네임은 한글·영문·숫자·밑줄·점·붙임표로 2~12자까지 쓸 수 있습니다',
  'nickname-taken': '이미 사용 중인 닉네임입니다',
  'account-closing': '탈퇴를 처리하는 중이라 바꿀 수 없습니다',
};

/** 프로필 고치기 실패. 서버가 준 문제 종류로 까닭을 고른다 */
export function profileSaveFailure(e: unknown): SettingsFailure {
  const type = (e as { type?: unknown } | null)?.type;
  return failureOf(e, (typeof type === 'string' && Object.hasOwn(PROFILE_SAVE_TEXT, type) ? PROFILE_SAVE_TEXT[type] : undefined) ?? (statusOf(e) === 400 ? '적은 값을 다시 확인해 주세요' : '저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요'));
}

/** 저장된 예매자 정보의 보낼 값. 빈칸은 지우기이고, 번호는 숫자만 보낸다. 번호 꼴이 틀리면 null을 돌려준다(보내지 않는다) */
export function savedBookerUpdate(name: string, phone: string): ProfileUpdate | null {
  const digits = phone.replace(/\D/g, '');
  if (phone.trim() !== '' && !/^(010[0-9]{8}|01[16789][0-9]{7,8})$/.test(digits)) return null;
  return { savedBookerName: name.trim() || null, savedBookerPhone: digits || null };
}

/** 연결이 끊겼을 때의 안내(화면 위 띠와 누를 수 없는 이유) */
export const OFFLINE_TEXT = '인터넷 연결이 끊겼습니다. 연결되면 다시 시도해 주세요';
