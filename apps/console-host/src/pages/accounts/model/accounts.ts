// SCR-064 관리 계정·세션 화면의 값·표기·권한·검사·오류 글(openapi /v1/ops/admin-accounts*).
// API 값을 화면이 쓰는 값으로 바꾸는 순수 함수만 둔다. 실제 호출은 accounts-api.ts(읽기)와 account-actions.ts(쓰기)가 한다.
// 정본: docs/api/openapi.yaml AdminAccount·AdminAccountDetail·AdminPermissionChange, docs/security/authz-matrix.md §6.1·§3.7,
// docs/planning/03 §2.7 A1~A16, d5 §7.12. 서버 title·detail 원문은 화면에 보이지 않는다(docs/frontend.md §4.1).
import { DESIGNATION_LABELS, isDesignation, type Designation } from '@/entities/operator';

export type AccountRole = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead' | 'partner_admin' | 'partner_member';
export type AccountGroup = 'OPS' | 'PARTNER';
export type AccountStatus = 'INVITED' | 'ACTIVE' | 'INVITE_EXPIRED' | 'REMOVED';
export type LockKind = 'NONE' | 'TIMED' | 'PROTECT';
export type LockReason = 'FAILED_ATTEMPTS' | 'SECOND_FACTOR_FAILURES' | 'PASSWORD_FAILURE_TOTAL';
export type PermissionAction = 'INVITED' | 'REINVITED' | 'ROLE_CHANGED' | 'DESIGNATED' | 'DESIGNATION_REVOKED' | 'REMOVED';
/** 초대로 줄 수 있는 역할. commander는 초대로 주지 않는다(authz-matrix §6.1) */
export type InviteRole = Exclude<AccountRole, 'commander'>;

export const ACCOUNT_ROLES: readonly AccountRole[] = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead', 'partner_admin', 'partner_member'];
export const OPS_ROLES: readonly AccountRole[] = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'];
export const PARTNER_ROLES: readonly AccountRole[] = ['partner_admin', 'partner_member'];
export const ACCOUNT_STATUSES: readonly AccountStatus[] = ['INVITED', 'ACTIVE', 'INVITE_EXPIRED', 'REMOVED'];
export const PERMISSION_ACTIONS: readonly PermissionAction[] = ['INVITED', 'REINVITED', 'ROLE_CHANGED', 'DESIGNATED', 'DESIGNATION_REVOKED', 'REMOVED'];

export interface AccountRow {
  adminAccountId: string;
  /** 서버가 가린 값만 준다. 삭제한 계정은 빈 값이다 */
  emailMasked: string;
  displayName: string | null;
  group: AccountGroup;
  role: AccountRole;
  promoterId?: string;
  status: AccountStatus;
  lockKind: LockKind;
  lockReason?: LockReason;
  lockedUntil?: string;
  totpEnrolled: boolean;
  passkeyCount: number;
  designations: Designation[];
  inviteExpiresAt?: string;
  lastLoginAt?: string;
  removedAt?: string;
  /** 역할 변경의 If-Match에 쓰는 판. 0이면 판을 받지 못했다 */
  version: number;
}

export interface AccountSession {
  sessionId: string;
  browser: string;
  os: string;
  createdAt: string;
  lastActiveAt: string;
}

export interface AccountDetail extends AccountRow {
  sessions: AccountSession[];
}

export interface PermissionChange {
  changedAt: string;
  action: PermissionAction;
  fromRole?: AccountRole;
  toRole?: AccountRole;
  designationKind?: Designation;
  actorAdminAccountId: string;
  actorRole: AccountRole;
  approvalId?: string;
  reason?: string;
}

export interface AccountPage {
  items: AccountRow[];
  nextCursor: string | null;
}

export interface PermissionChangePage {
  items: PermissionChange[];
  nextCursor: string | null;
}

export interface PromoterOption {
  promoterId: string;
  legalName: string;
}

export interface InviteDraft {
  email: string;
  displayName: string;
  role: InviteRole;
  promoterId: string;
}

const KST = 'Asia/Seoul';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const optionalStr = (v: unknown): string | undefined => {
  const s = str(v).trim();
  return s === '' ? undefined : s;
};
const int = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0);

export const isAccountRole = (v: unknown): v is AccountRole => typeof v === 'string' && (ACCOUNT_ROLES as readonly string[]).includes(v);
export const isPartnerRole = (role: AccountRole): boolean => PARTNER_ROLES.includes(role);
export const isAccountStatus = (v: unknown): v is AccountStatus => typeof v === 'string' && (ACCOUNT_STATUSES as readonly string[]).includes(v);
export const isAccountGroup = (v: unknown): v is AccountGroup => v === 'OPS' || v === 'PARTNER';
const isLockKind = (v: unknown): v is LockKind => v === 'NONE' || v === 'TIMED' || v === 'PROTECT';
const isLockReason = (v: unknown): v is LockReason => v === 'FAILED_ATTEMPTS' || v === 'SECOND_FACTOR_FAILURES' || v === 'PASSWORD_FAILURE_TOTAL';
const isPermissionAction = (v: unknown): v is PermissionAction => typeof v === 'string' && (PERMISSION_ACTIONS as readonly string[]).includes(v);

export const groupOfRole = (role: AccountRole): AccountGroup => (isPartnerRole(role) ? 'PARTNER' : 'OPS');

/** 목록·상세 응답의 한 줄. 계정 ID가 없으면 화면에 올리지 않는다 */
export function mapAccount(raw: unknown): AccountRow | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const adminAccountId = str(o.adminAccountId);
  if (adminAccountId === '') return null;
  const role = isAccountRole(o.role) ? o.role : 'viewer';
  const group = isAccountGroup(o.group) ? o.group : groupOfRole(role);
  const status = isAccountStatus(o.status) ? o.status : 'INVITED';
  return {
    adminAccountId,
    emailMasked: str(o.emailMasked),
    displayName: optionalStr(o.displayName) ?? null,
    group,
    role,
    ...(optionalStr(o.promoterId) ? { promoterId: str(o.promoterId) } : {}),
    status,
    lockKind: isLockKind(o.lockKind) ? o.lockKind : 'NONE',
    ...(isLockReason(o.lockReason) ? { lockReason: o.lockReason } : {}),
    ...(optionalStr(o.lockedUntil) ? { lockedUntil: str(o.lockedUntil) } : {}),
    totpEnrolled: o.totpEnrolled === true,
    passkeyCount: typeof o.passkeyCount === 'number' && Number.isSafeInteger(o.passkeyCount) && o.passkeyCount >= 0 ? o.passkeyCount : 0,
    designations: Array.isArray(o.designations) ? o.designations.filter(isDesignation) : [],
    ...(optionalStr(o.inviteExpiresAt) ? { inviteExpiresAt: str(o.inviteExpiresAt) } : {}),
    ...(optionalStr(o.lastLoginAt) ? { lastLoginAt: str(o.lastLoginAt) } : {}),
    ...(optionalStr(o.removedAt) ? { removedAt: str(o.removedAt) } : {}),
    version: int(o.version),
  };
}

export function mapAccountPage(raw: unknown): AccountPage {
  if (typeof raw !== 'object' || raw === null) return { items: [], nextCursor: null };
  const o = raw as Record<string, unknown>;
  const items = Array.isArray(o.items) ? o.items.flatMap((v) => {
    const a = mapAccount(v);
    return a ? [a] : [];
  }) : [];
  const cursor = str(o.nextCursor);
  return { items, nextCursor: cursor === '' ? null : cursor };
}

export function mapSession(raw: unknown): AccountSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const sessionId = str(o.sessionId);
  if (sessionId === '') return null;
  return {
    sessionId,
    browser: optionalStr(o.browser) ?? '알 수 없는 브라우저',
    os: optionalStr(o.os) ?? '알 수 없는 운영체제',
    createdAt: str(o.createdAt),
    lastActiveAt: str(o.lastActiveAt),
  };
}

export function mapAccountDetail(raw: unknown): AccountDetail | null {
  const base = mapAccount(raw);
  if (!base) return null;
  const o = raw as Record<string, unknown>;
  const sessions = Array.isArray(o.sessions) ? o.sessions.flatMap((v) => {
    const s = mapSession(v);
    return s ? [s] : [];
  }) : [];
  return { ...base, sessions };
}

export function mapPermissionChange(raw: unknown): PermissionChange | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const changedAt = str(o.changedAt);
  const action = o.action;
  if (changedAt === '' || !isPermissionAction(action)) return null;
  return {
    changedAt,
    action,
    ...(isAccountRole(o.fromRole) ? { fromRole: o.fromRole } : {}),
    ...(isAccountRole(o.toRole) ? { toRole: o.toRole } : {}),
    ...(typeof o.designationKind === 'string' && isDesignation(o.designationKind) ? { designationKind: o.designationKind } : {}),
    actorAdminAccountId: str(o.actorAdminAccountId),
    actorRole: isAccountRole(o.actorRole) ? o.actorRole : 'viewer',
    ...(optionalStr(o.approvalId) ? { approvalId: str(o.approvalId) } : {}),
    ...(optionalStr(o.reason) ? { reason: str(o.reason) } : {}),
  };
}

export function mapPermissionPage(raw: unknown): PermissionChangePage {
  if (typeof raw !== 'object' || raw === null) return { items: [], nextCursor: null };
  const o = raw as Record<string, unknown>;
  const items = Array.isArray(o.items) ? o.items.flatMap((v) => {
    const c = mapPermissionChange(v);
    return c ? [c] : [];
  }) : [];
  const cursor = str(o.nextCursor);
  return { items, nextCursor: cursor === '' ? null : cursor };
}

export function mapPromoterOptions(raw: unknown): PromoterOption[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const items = (raw as Record<string, unknown>).items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((v) => {
    if (typeof v !== 'object' || v === null) return [];
    const o = v as Record<string, unknown>;
    const promoterId = str(o.promoterId);
    if (promoterId === '') return [];
    const legalName = optionalStr(o.legalName) ?? promoterId;
    return [{ promoterId, legalName }];
  });
}

/** 표시 이름. 없으면 본인 확인용으로 가린 이메일을 쓴다 */
export const accountName = (a: Pick<AccountRow, 'displayName' | 'emailMasked'>): string => a.displayName?.trim() || a.emailMasked || '이름 없음';

export const ROLE_LABELS: Record<AccountRole, string> = {
  viewer: 'viewer',
  operator: 'operator',
  commander: 'commander',
  cs_agent: 'cs_agent',
  cs_lead: 'cs_lead',
  partner_admin: '파트너 관리자',
  partner_member: '파트너 실무자',
};
export const roleLabel = (role: AccountRole): string => ROLE_LABELS[role];

export const STATUS_LABELS: Record<AccountStatus, string> = {
  ACTIVE: '활성',
  INVITED: '초대됨',
  INVITE_EXPIRED: '초대 만료',
  REMOVED: '삭제',
};
export const statusLabel = (status: AccountStatus): string => STATUS_LABELS[status];

export function statusTone(status: AccountStatus): 'success' | 'primary' | 'warning' | 'outline' {
  switch (status) {
    case 'ACTIVE':
      return 'success';
    case 'INVITED':
      return 'primary';
    case 'INVITE_EXPIRED':
      return 'warning';
    case 'REMOVED':
      return 'outline';
  }
}

export function lockLabel(lockKind: LockKind): string {
  switch (lockKind) {
    case 'NONE':
      return '잠금 없음';
    case 'TIMED':
      return '로그인 실패 잠금';
    case 'PROTECT':
      return '보호 잠금';
  }
}

const LOCK_REASON_LABELS: Record<LockReason, string> = {
  FAILED_ATTEMPTS: '계정 연속 실패 5회',
  SECOND_FACTOR_FAILURES: '2단계 확인 실패 5회',
  PASSWORD_FAILURE_TOTAL: '비밀번호 연속 실패 누계 100회',
};

/** 잠금 상세. 계정 주인에게는 보호 잠금의 원인을 알리지 않는다(auth-controls §3.2) */
export function lockText(a: Pick<AccountRow, 'lockKind' | 'lockReason' | 'lockedUntil'>): string {
  if (a.lockKind === 'NONE') return '잠금 없음';
  if (a.lockKind === 'PROTECT') return '보호 잠금 · 재초대로만 풀립니다';
  // 풀리는 시각은 ADR-0571 전에 건 잠금에만 있다
  const until = a.lockedUntil ? ` · ${formatKstDateTime(a.lockedUntil)}에 풀림` : ' · 본인이 메일 링크와 인증 앱 코드로 풉니다';
  const why = a.lockReason ? ` · ${LOCK_REASON_LABELS[a.lockReason]}` : '';
  return `로그인 실패 잠금${why}${until}`;
}

export const designationLabel = (d: Designation): string => DESIGNATION_LABELS[d];

/** 인증 앱·패스키 등록 상태(목록의 '인증 앱' 칸) */
export function authenticatorText(a: Pick<AccountRow, 'status' | 'totpEnrolled' | 'passkeyCount'>): string {
  if (a.status === 'INVITED' || a.status === 'INVITE_EXPIRED') return '등록 전';
  if (!a.totpEnrolled) return '미등록';
  return a.passkeyCount > 0 ? `등록됨 · 패스키 ${a.passkeyCount}개` : '등록됨 · 패스키 없음';
}

/** KST 날짜 '10/15(목)'. 값이 없거나 잘못되면 '—' */
export function formatKstDate(iso: string | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(new Date(t));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}(${get('weekday')})`;
}

/** KST 날짜·시각 '10/15(목) 14:20 KST' */
export function formatKstDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t));
  return `${formatKstDate(iso)} ${time} KST`;
}

export function sessionLabel(s: AccountSession): string {
  return `${s.browser} · ${s.os}`;
}

const PERMISSION_ACTION_LABELS: Record<PermissionAction, string> = {
  INVITED: '계정 초대',
  REINVITED: '재초대',
  ROLE_CHANGED: '역할 변경',
  DESIGNATED: '지정',
  DESIGNATION_REVOKED: '지정 거두기',
  REMOVED: '계정 삭제',
};

/** 권한 이력 한 줄의 제목. 역할·지정은 바뀐 값을 함께 보인다 */
export function permissionText(c: PermissionChange): string {
  switch (c.action) {
    case 'ROLE_CHANGED':
      return `역할 변경 ${c.fromRole ? roleLabel(c.fromRole) : '?'} → ${c.toRole ? roleLabel(c.toRole) : '?'}`;
    case 'DESIGNATED':
      return `지정 ${c.designationKind ? designationLabel(c.designationKind) : '?'}`;
    case 'DESIGNATION_REVOKED':
      return `지정 거두기 ${c.designationKind ? designationLabel(c.designationKind) : '?'}`;
    default:
      return PERMISSION_ACTION_LABELS[c.action];
  }
}

/** 권한 이력 한 줄의 아래 글: 시각 · 한 사람 · 사유 */
export function permissionMeta(c: PermissionChange): string {
  const who = roleLabel(c.actorRole);
  const reason = c.reason ? ` · ${c.reason}` : '';
  return `${formatKstDateTime(c.changedAt)} · ${who}${reason}`;
}

/** 이 화면을 쓸 수 있는 역할인가. 서버도 요청마다 다시 본다(화면 판정은 편의다, ASVS 8.1.1) */
export const canUseAccounts = (role: string | null | undefined): boolean => role === 'operator' || role === 'commander';

/** 초대할 수 있는 역할. operator는 파트너 계정만, commander는 commander를 뺀 나머지 */
export function inviteRolesFor(actorRole: string | null | undefined): readonly InviteRole[] {
  if (actorRole === 'operator') return PARTNER_ROLES.filter((r): r is InviteRole => r !== 'commander');
  if (actorRole === 'commander') return [...OPS_ROLES, ...PARTNER_ROLES].filter((r): r is InviteRole => r !== 'commander');
  return [];
}

/** 대상 계정의 역할을 바꿀 때 고를 수 있는 역할. 파트너↔관제 사이는 바꾸지 않는다 */
export function roleChoicesFor(actorRole: string | null | undefined, targetRole: AccountRole): readonly AccountRole[] {
  if (actorRole === 'operator') return isPartnerRole(targetRole) ? PARTNER_ROLES : [];
  if (actorRole === 'commander') return isPartnerRole(targetRole) ? PARTNER_ROLES : OPS_ROLES;
  return [];
}

export function inviteIssue(draft: InviteDraft, actorRole: string | null | undefined): string | null {
  if (!canUseAccounts(actorRole)) return '이 화면은 operator·commander만 씁니다';
  if (!inviteRolesFor(actorRole).includes(draft.role)) {
    return actorRole === 'operator' ? 'operator는 파트너 계정만 초대할 수 있습니다' : '이 역할로는 초대할 수 없습니다';
  }
  const email = draft.email.trim();
  if (email.length < 3 || email.length > 254 || !EMAIL.test(email)) return '업무 이메일을 정확히 적어 주세요';
  const name = draft.displayName.trim();
  if (name.length < 1 || [...name].length > 30) return '표시 이름은 1~30자입니다';
  if (isPartnerRole(draft.role) && draft.promoterId.trim() === '') return '파트너 계정은 소속 파트너사를 골라야 합니다';
  return null;
}

export function inviteBodyOf(draft: InviteDraft): { email: string; displayName: string; role: InviteRole; promoterId?: string } | null {
  if (isPartnerRole(draft.role)) {
    return { email: draft.email.trim(), displayName: draft.displayName.trim(), role: draft.role, promoterId: draft.promoterId.trim() };
  }
  return { email: draft.email.trim(), displayName: draft.displayName.trim(), role: draft.role };
}

export interface RoleChangeInput {
  actorRole: string | null | undefined;
  actorAccountId: string;
  target: AccountRow;
  role: AccountRole;
  reason: string;
}

/** 역할 변경 전 화면 검사. 통과해도 서버가 If-Match·재인증·2인 승인을 다시 본다 */
export function changeRoleIssue(input: RoleChangeInput): string | null {
  const { actorRole, actorAccountId, target, role, reason } = input;
  if (!canUseAccounts(actorRole)) return '이 화면은 operator·commander만 씁니다';
  if (target.adminAccountId === actorAccountId) return '자기 계정의 역할은 바꿀 수 없습니다';
  if (target.status === 'REMOVED') return '삭제한 계정의 역할은 바꿀 수 없습니다';
  if (target.role === role) return '지금 역할과 같습니다';
  if (isPartnerRole(target.role) !== isPartnerRole(role)) return '파트너 역할과 관제 역할 사이는 바꿀 수 없습니다';
  if (actorRole === 'operator' && (!isPartnerRole(target.role) || !isPartnerRole(role))) {
    return 'operator는 파트너 계정의 역할만 바꿀 수 있습니다';
  }
  const text = reason.trim();
  if (text.length < 1 || [...text].length > 500) return '역할을 바꾸는 사유를 1~500자로 적어 주세요';
  return null;
}

/** 역할 단추를 막는 까닭(열 수 있으면 null) */
export function roleOpenIssue(actorRole: string | null | undefined, actorAccountId: string | undefined, target: Pick<AccountRow, 'adminAccountId' | 'role'>): string | null {
  if (target.adminAccountId === actorAccountId) return '자기 계정의 역할은 바꿀 수 없습니다';
  return roleChoicesFor(actorRole, target.role).some((r) => r !== target.role) ? null : '바꿀 수 있는 역할이 없습니다';
}

export type DesignationKind = Designation;
/** 화면 순서. 부정 거래 조사관만 cs_lead에게도 줄 수 있다(authz-matrix §3.7) */
export const DESIGNATION_KINDS: readonly DesignationKind[] = ['FRAUD_INVESTIGATOR', 'ACCESS_REVIEWER', 'PSEUDONYM_HANDLER'];

/** 이 계정에 이 지정을 줄 수 없는 까닭(없으면 null). 90일 냉각 기간은 서버만 안다(409 designation-conflict) */
export function designationBlock(target: Pick<AccountRow, 'adminAccountId' | 'role' | 'status' | 'designations'>, actorAccountId: string, kind: DesignationKind): string | null {
  if (target.adminAccountId === actorAccountId) return '자기 자신은 지정할 수 없습니다';
  if (target.status !== 'ACTIVE') return '활성 계정만 지정할 수 있습니다';
  if (kind === 'FRAUD_INVESTIGATOR' ? target.role !== 'commander' && target.role !== 'cs_lead' : target.role !== 'commander') {
    return kind === 'FRAUD_INVESTIGATOR' ? 'commander와 cs_lead 계정만 지정할 수 있습니다' : 'commander 계정만 지정할 수 있습니다';
  }
  const rival: DesignationKind | null = kind === 'FRAUD_INVESTIGATOR' ? 'PSEUDONYM_HANDLER' : kind === 'PSEUDONYM_HANDLER' ? 'FRAUD_INVESTIGATOR' : null;
  if (rival && target.designations.includes(rival)) return `${designationLabel(rival)} 지정과 함께 둘 수 없습니다`;
  return null;
}

/** 지정 단추를 막는 까닭(열 수 있으면 null). 거두기는 자기 계정도 된다 */
export function designationOpenIssue(actorRole: string | null | undefined, target: Pick<AccountRow, 'role' | 'status' | 'designations'>): string | null {
  if (actorRole !== 'commander') return '지정은 commander가 합니다';
  if (isPartnerRole(target.role)) return '파트너 계정에는 지정이 없습니다';
  if (target.designations.length > 0) return null;
  if (target.status !== 'ACTIVE') return '활성 계정만 지정할 수 있습니다';
  return target.role === 'commander' || target.role === 'cs_lead' ? null : 'commander와 cs_lead 계정만 지정할 수 있습니다';
}

/** 세션 강제 종료 전 화면 검사. 재인증은 없다(끊는 쪽의 안전 조치, authz-matrix §6.1) */
export function sessionEndIssue(actorRole: string | null | undefined, target: Pick<AccountRow, 'status'>): string | null {
  if (!canUseAccounts(actorRole)) return '이 화면은 operator·commander만 씁니다';
  if (target.status === 'REMOVED') return '삭제한 계정의 세션은 없습니다';
  return null;
}

/** 응답의 ETag. 없으면 판(version)으로 만든다. 판이 0이면 null이라 역할 변경을 보내지 않는다 */
export function etagOf(version: number | null | undefined): string | null {
  return typeof version === 'number' && Number.isSafeInteger(version) && version > 0 ? `"${version}"` : null;
}

export function etagFrom(headers: { get(name: string): string | null } | undefined, version: number): string | null {
  const raw = headers?.get('etag')?.trim();
  if (raw && /^(?:W\/)?"\d{1,15}"$/.test(raw)) return raw;
  return etagOf(version);
}

/** 서버 Problem을 우리 글로. type은 주소의 끝 경로다(api-client error.ts) */
export function accountProblem({ status, type }: { status: number; type?: string | undefined }): string {
  if (type === 'invalid-account') return '서버 응답에서 계정을 읽지 못했습니다. 목록을 새로 고쳐 주세요';
  if (status === 0) return '관제 API에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 401) return '로그인이 만료되었습니다. 다시 로그인해 주세요';
  if (status === 400) return '입력한 값이 맞지 않습니다. 다시 확인해 주세요';
  if (status === 403) {
    switch (type) {
      case 'reauth-required':
        return '다시 인증하지 않았거나 재인증이 만료되었습니다. 다시 인증해 주세요';
      case 'admin-role-not-allowed':
        return '이 역할의 계정은 다룰 수 없습니다';
      case 'self-target-forbidden':
        return '자기 계정에는 할 수 없습니다';
      default:
        return '이 작업을 할 권한이 없습니다';
    }
  }
  if (status === 404) return '계정을 찾을 수 없습니다. 목록을 새로 고친 뒤 다시 시도해 주세요';
  if (status === 409) {
    switch (type) {
      case 'admin-account-state-conflict':
        return '지금 계정 상태에서는 할 수 없습니다. 새로 고친 뒤 다시 시도해 주세요';
      case 'last-partner-admin':
        return '파트너사의 마지막 관리자는 낮추거나 지울 수 없습니다';
      case 'admin-email-in-use':
        return '같은 업무 이메일의 관리 계정이 이미 있습니다. 이메일을 확인해 주세요';
      case 'commander-removal-needs-role-change':
        return 'commander는 역할을 먼저 내린 뒤 삭제할 수 있습니다';
      case 'designation-exists':
        return '이미 같은 지정이 있습니다. 계정을 새로 고쳐 확인해 주세요';
      case 'designation-conflict':
        return '부정 거래 조사관과 가명정보 취급자는 함께 둘 수 없습니다. 다른 쪽 지정을 거둔 지 90일이 지나야 합니다';
      case 'idempotency-request-in-progress':
        return '같은 요청을 아직 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요';
      default:
        return '다른 운영자가 먼저 바꿨거나 지금 상태와 맞지 않습니다. 새로 고친 뒤 다시 시도해 주세요';
    }
  }
  if (status === 412) return '다른 운영자가 먼저 고쳤습니다. 계정을 다시 읽은 뒤 다시 시도해 주세요';
  if (status === 422) {
    switch (type) {
      case 'role-group-mismatch':
        return '파트너 역할과 관제 역할 사이는 바꿀 수 없습니다';
      case 'designation-target-not-commander':
        return '이 지정은 활성 commander 계정에만 줄 수 있습니다';
      case 'designation-target-not-eligible':
        return '부정 거래 조사관은 활성 commander와 cs_lead 계정에만 줄 수 있습니다';
      case 'promoter-mismatch':
        return '관제 역할에는 소속 파트너사를 넣지 않습니다';
      case 'unknown-promoter':
        return '등록되지 않은 파트너사입니다. 파트너사를 다시 골라 주세요';
      case 'first-partner-account-must-be-admin':
        return '파트너사의 첫 계정은 파트너 관리자로만 초대할 수 있습니다';
      case 'idempotency-key-reused':
        return '같은 요청 키를 다른 내용에 썼습니다. 화면을 새로 고친 뒤 다시 시도해 주세요';
      default:
        return '입력한 값과 지금 계정 상태를 확인해 주세요';
    }
  }
  if (status === 428) return '계정을 다시 읽은 뒤 역할을 바꿀 수 있습니다';
  if (status === 429) return '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 503 && type === 'reauth-unavailable') return '지금은 다시 인증할 수 없습니다. 잠시 뒤 다시 로그인해 주세요';
  if (status === 503) return '일시적인 오류입니다. 잠시 뒤 다시 시도해 주세요';
  return '요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
