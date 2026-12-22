// 관리 계정 저장소의 메모리 구현(시험·로컬, BUILD_ORDER BOT-110·BOT-111). 계정을 만드는 길(초대)은 BOT-150이라 시험은 create로 바로 만든다.
import { FRESH_LOGIN_STATE, type AccountLoginState, type NoticeKind } from '../domain/login-rules.js';
import { randomUUID } from 'node:crypto';
import type { AdminAccountRequestKind, AdminAccountRow, AdminAccountStore, AdminAud, AdminInvitationRow, AdminInvitationStore, AdminLoginAccount, AdminLoginStore, AdminManagementStore, AdminManagementTx, AdminPasskeyRow, AdminPasskeyStore, AdminReauthRecord, AdminRefreshRow, AdminRefreshStore, AdminRefreshTx, AdminRole, InvitationStage, ManagedAccount, AdminSecondStepStore, AdminSessionEndReason, AdminSessionRow, AdminSessionStore, AdminStatus, AdminTotpState, AdminUnlockStore, DesignationKind, LoginStepRow, PendingNotice, UnlockLinkRow } from '../domain/ports.js';
import { DESIGNATION_KINDS, type SecondStepUse } from '../domain/ports.js';
import type { ReauthAct, ReauthFactor } from '../domain/passkey.js';

type Row = AdminAccountRow &
  AccountLoginState & { updatedAt: number; passwordChangeRequired: boolean; secondFactorFailures: number; lastLoginAt: number | null; totpSeedEnc: Buffer | null; totpPendingEnc: Buffer | null; totpPendingSessionId: string | null; totpPendingFailures: number; totpLastStep: number | null; inviteTokenHash: Buffer | null; inviteExpiresAt: number | null; inviteStepHash: Buffer | null; inviteStepExpiresAt: number | null; inviteStepStage: InvitationStage | null; inviteStepCodeFailures: number; invitationAcceptedAt: number | null; removedAt: number | null; version: number };
type SessionRow = { id: string; accountId: string; aud: AdminAud; refreshHash: string; prevRefreshHash: string | null; rotatedAt: number | null; refreshUsed: boolean; refreshFamily: string; pairRef: string; deviceLabel: string | null; createdAt: number; absoluteExpiresAt: number; idleExpiresAt: number; terminatedAt: number | null; terminationReason: string | null };
/** 패스키 행 복사(structuredClone은 Buffer를 평범한 Uint8Array로 바꾸므로 쓰지 않는다) */
const clonePasskey = (p: AdminPasskeyRow): AdminPasskeyRow => ({ ...p, credentialId: Buffer.from(p.credentialId), publicKey: Buffer.from(p.publicKey), transports: [...p.transports] });
type Step = { id: string; accountId: string; tokenHash: string; aud: AdminAud; pairRef: string; createdAt: number; expiresAt: number; usedAt: number | null; knownSource: boolean; passwordOnlyNoticedAt: number | null };

export class MemoryAdminAccountStore implements AdminAccountStore, AdminLoginStore, AdminSecondStepStore, AdminUnlockStore, AdminSessionStore, AdminRefreshStore, AdminManagementStore, AdminPasskeyStore, AdminInvitationStore {
  readonly #rows = new Map<string, Row>();
  readonly #notices: { id: string; accountId: string; kind: NoticeKind; at: number; sentAt: number | null; attempts?: number; nextAttemptAt?: number }[] = [];
  readonly #links: (UnlockLinkRow & { tokenHash: string })[] = [];
  readonly #known = new Map<string, number>();
  readonly #steps: Step[] = [];
  readonly #recovery: { id: string; accountId: string; phc: string }[] = [];
  readonly #sessions: SessionRow[] = [];
  readonly #terminated: { accountId: string; sessionId: string; reason: string }[] = [];
  /** 발급한 리프레시 토큰 해시(16진수) → 세션·패밀리·절대 만료(BOT-130) */
  readonly #issued = new Map<string, { sessionId: string; refreshFamily: string; expiresAt: number }>();
  /** 관리 계정 지정(BOT-151) */
  readonly #designations: { id: string; accountId: string; kind: DesignationKind; basis: string; by: string; at: number; revokedAt: number | null }[] = [];
  /** 관리 호출의 멱등 기록(BOT-150) */
  readonly #requests = new Map<string, { kind: AdminAccountRequestKind; accountId: string; result: string; at: number }>();
  /** 패스키와 재인증 기록(BOT-122) */
  readonly #passkeys: AdminPasskeyRow[] = [];
  readonly #reauths: (AdminReauthRecord & { usedAt: number | null })[] = [];

  /** 시험용: 계정을 만든다(이메일은 소문자·앞뒤 빈칸 제거, 삭제하지 않은 계정 사이에서 하나) */
  create(i: { id: string; role: AdminRole; email: string; status?: AdminStatus; promoterId?: string | null; displayName?: string | null; now: number }): void {
    const email = i.email.trim().toLowerCase();
    if ([...this.#rows.values()].some((r) => r.status !== 'REMOVED' && r.email === email)) throw new Error('같은 업무 이메일의 계정이 있다');
    this.#rows.set(i.id, {
      id: i.id,
      role: i.role,
      promoterId: i.promoterId ?? null,
      status: i.status ?? 'INVITED',
      email,
      displayName: i.displayName ?? null,
      passwordPhc: null,
      breachCheckedAt: null,
      updatedAt: i.now,
      passwordChangeRequired: false,
      lastLoginAt: null,
      totpSeedEnc: null,
      totpPendingEnc: null,
      totpPendingSessionId: null,
      totpPendingFailures: 0,
      totpLastStep: null,
      inviteTokenHash: null,
      inviteExpiresAt: null,
      inviteStepHash: null,
      inviteStepExpiresAt: null,
      inviteStepStage: null,
      inviteStepCodeFailures: 0,
      invitationAcceptedAt: null,
      removedAt: null,
      version: 1,
      ...structuredClone(FRESH_LOGIN_STATE),
    });
  }

  /** 시험용: 삭제 상태로 바꾼다(삭제 경로는 BOT-150) */
  remove(id: string): void {
    const r = this.#rows.get(id);
    if (r) this.#rows.set(id, { ...r, status: 'REMOVED', inviteStepHash: null, inviteStepExpiresAt: null, inviteStepStage: null, inviteStepCodeFailures: 0 });
  }

  /** 시험용: 역할을 바로 바꾼다(바꾸는 길은 BOT-150) */
  setRole(id: string, role: AdminRole): void {
    const r = this.#rows.get(id);
    if (r) r.role = role;
  }

  /** 시험용: 비밀번호 바꾸기 필요 표시를 바로 켜거나 끈다(켜는 길은 BOT-121) */
  setPasswordChangeRequired(id: string, v: boolean): void {
    const r = this.#rows.get(id);
    if (r) r.passwordChangeRequired = v;
  }

  /** 시험용: 행 객체 그 자체(복사하지 않음) */
  rowForTest(id: string): Row | undefined {
    return this.#rows.get(id);
  }

  /** 시험용: 한 행을 그대로 본다 */
  peek(id: string): Row | undefined {
    const r = this.#rows.get(id);
    return r && structuredClone(r);
  }

  /** 시험용: 그 계정에 적은 알림 종류(적은 차례) */
  notices(id: string): NoticeKind[] {
    return this.#notices.filter((n) => n.accountId === id).map((n) => n.kind);
  }

  allNotices(): { id: string; accountId: string; kind: NoticeKind; at: number; sentAt: number | null }[] {
    return this.#notices.map((n) => ({ ...n }));
  }

  /** 시험용: 그 계정의 로그인 단계 행(토큰 해시는 16진수) */
  loginSteps(id: string): Step[] {
    return this.#steps.filter((s) => s.accountId === id).map((s) => ({ ...s }));
  }

  async get(id: string): Promise<AdminAccountRow | null> {
    const r = this.#rows.get(id);
    if (!r) return null;
    return { id: r.id, role: r.role, promoterId: r.promoterId, status: r.status, email: r.email, displayName: r.displayName, passwordPhc: r.passwordPhc, breachCheckedAt: r.breachCheckedAt };
  }

  async setPassword(i: { id: string; phc: string; breachCheckedAt: number; now: number }): Promise<boolean> {
    const r = this.#rows.get(i.id);
    if (!r || r.status === 'REMOVED') return false;
    this.#rows.set(i.id, { ...r, passwordPhc: i.phc, breachCheckedAt: i.breachCheckedAt, passwordChangeRequired: false, updatedAt: i.now });
    return true;
  }

  async findForLogin(email: string): Promise<AdminLoginAccount | null> {
    const e = email.trim().toLowerCase();
    const r = [...this.#rows.values()].find((x) => x.status !== 'REMOVED' && x.email === e);
    return r ? this.#loginView(r) : null;
  }

  // ── 초대 수락(F-09-6 BOT-152) ──
  #invitationRow(r: Row): AdminInvitationRow {
    return {
      accountId: r.id,
      role: r.role,
      email: r.email,
      displayName: r.displayName,
      status: r.status,
      inviteExpiresAt: r.inviteExpiresAt,
      stepStage: r.inviteStepStage,
      stepExpiresAt: r.inviteStepExpiresAt,
      stepCodeFailures: r.inviteStepCodeFailures,
    };
  }

  async findByInvitationTokenHash(tokenHash: Buffer): Promise<AdminInvitationRow | null> {
    for (const r of this.#rows.values()) {
      if (r.status === 'INVITED' && r.inviteTokenHash?.equals(tokenHash)) return this.#invitationRow(r);
    }
    return null;
  }

  async resetInvitationAcceptance(i: { accountId: string; stepHash: Buffer; expiresAt: number; now: number }): Promise<boolean> {
    const r = this.#rows.get(i.accountId);
    if (!r || r.status !== 'INVITED' || r.inviteExpiresAt === null || r.inviteExpiresAt <= i.now) return false;
    Object.assign(r, {
      passwordPhc: null,
      breachCheckedAt: null,
      passwordChangeRequired: false,
      totpSeedEnc: null,
      totpPendingEnc: null,
      totpPendingSessionId: null,
      totpPendingFailures: 0,
      totpLastStep: null,
      inviteStepHash: Buffer.from(i.stepHash),
      inviteStepExpiresAt: i.expiresAt,
      inviteStepStage: 'PASSWORD',
      inviteStepCodeFailures: 0,
      invitationAcceptedAt: null,
      updatedAt: i.now,
    });
    for (let k = this.#recovery.length - 1; k >= 0; k--) if (this.#recovery[k]!.accountId === i.accountId) this.#recovery.splice(k, 1);
    for (let k = this.#passkeys.length - 1; k >= 0; k--) if (this.#passkeys[k]!.accountId === i.accountId) this.#passkeys.splice(k, 1);
    return true;
  }

  async findInvitationStep(stepHash: Buffer): Promise<AdminInvitationRow | null> {
    for (const r of this.#rows.values()) {
      if (r.status === 'INVITED' && r.inviteStepHash?.equals(stepHash) && r.inviteStepExpiresAt !== null) return this.#invitationRow(r);
    }
    return null;
  }

  async advanceInvitationStage(i: { accountId: string; from: InvitationStage; to: InvitationStage; now: number }): Promise<boolean> {
    const r = this.#rows.get(i.accountId);
    if (!r || r.status !== 'INVITED' || r.inviteStepStage !== i.from || r.inviteStepExpiresAt === null || r.inviteStepExpiresAt <= i.now) return false;
    Object.assign(r, { inviteStepStage: i.to, inviteStepCodeFailures: 0, updatedAt: i.now });
    return true;
  }

  async recordInvitationCodeFailure(accountId: string, now: number): Promise<{ failures: number; invalidated: boolean }> {
    const r = this.#rows.get(accountId);
    if (!r || r.status !== 'INVITED' || r.inviteStepStage !== 'TOTP') return { failures: 0, invalidated: true };
    r.inviteStepCodeFailures += 1;
    const failures = r.inviteStepCodeFailures;
    r.updatedAt = now;
    if (failures >= 5) {
      Object.assign(r, { inviteStepHash: null, inviteStepExpiresAt: null, inviteStepStage: null, inviteStepCodeFailures: 0 });
      return { failures, invalidated: true };
    }
    return { failures, invalidated: false };
  }

  async confirmInvitationTotp(i: { accountId: string; seedEnc: Buffer; step: number; recoveryPhcs: string[]; now: number }): Promise<boolean> {
    const r = this.#rows.get(i.accountId);
    if (!r || r.status !== 'INVITED' || r.inviteStepStage !== 'TOTP' || !r.totpPendingEnc || !r.totpPendingEnc.equals(i.seedEnc)) return false;
    Object.assign(r, {
      totpSeedEnc: Buffer.from(i.seedEnc),
      totpPendingEnc: null,
      totpPendingSessionId: null,
      totpPendingFailures: 0,
      totpLastStep: i.step,
      inviteStepStage: 'PASSKEY',
      inviteStepCodeFailures: 0,
      updatedAt: i.now,
    });
    for (let k = this.#recovery.length - 1; k >= 0; k--) if (this.#recovery[k]!.accountId === i.accountId) this.#recovery.splice(k, 1);
    for (const phc of i.recoveryPhcs) this.#recovery.push({ id: randomUUID(), accountId: i.accountId, phc });
    return true;
  }

  async addInvitationPasskey(row: AdminPasskeyRow, limit: number, now: number): Promise<'ADDED' | 'LIMIT' | 'EXISTS' | 'NOT_INVITED'> {
    const r = this.#rows.get(row.accountId);
    if (!r || r.status !== 'INVITED' || r.inviteStepStage !== 'PASSKEY') return 'NOT_INVITED';
    if (this.#passkeys.filter((p) => p.accountId === row.accountId).length >= limit) return 'LIMIT';
    if (this.#passkeys.some((p) => p.credentialId.equals(row.credentialId))) return 'EXISTS';
    this.#passkeys.push(clonePasskey(row));
    this.#notices.push({ id: randomUUID(), accountId: row.accountId, kind: 'PASSKEY_ADDED', at: now, sentAt: null });
    return 'ADDED';
  }

  async completeInvitation(i: { accountId: string; displayName?: string; now: number }): Promise<boolean> {
    const r = this.#rows.get(i.accountId);
    if (!r || r.status !== 'INVITED' || r.inviteStepStage !== 'PASSKEY') return false;
    Object.assign(r, {
      status: 'ACTIVE',
      inviteTokenHash: null,
      inviteExpiresAt: null,
      inviteStepHash: null,
      inviteStepExpiresAt: null,
      inviteStepStage: null,
      inviteStepCodeFailures: 0,
      totpPendingEnc: null,
      totpPendingSessionId: null,
      totpPendingFailures: 0,
      invitationAcceptedAt: i.now,
      ...(i.displayName !== undefined ? { displayName: i.displayName } : {}),
      updatedAt: i.now,
      version: r.version + 1,
    });
    return true;
  }

  #loginView(r: Row): AdminLoginAccount {
    const state: AccountLoginState = { failedAttempts: r.failedAttempts, passwordFailureTotal: r.passwordFailureTotal, secondFactorFailures: r.secondFactorFailures, lockKind: r.lockKind, lockedUntil: r.lockedUntil, recentLockAt: [...r.recentLockAt], lockReason: r.lockReason, lockedAt: r.lockedAt };
    return { id: r.id, role: r.role, status: r.status, passwordPhc: r.passwordPhc, breachCheckedAt: r.breachCheckedAt, passwordChangeRequired: r.passwordChangeRequired, state };
  }

  async updateLoginState(id: string, now: number, fn: (cur: AccountLoginState) => { next: AccountLoginState; notices: NoticeKind[] } | null): Promise<AccountLoginState | null> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED') return null;
    const cur = this.#loginView(r).state;
    const d = fn(cur);
    if (!d) return cur;
    Object.assign(r, structuredClone(d.next), { updatedAt: now });
    for (const kind of d.notices) this.#notices.push({ id: randomUUID(), accountId: id, kind, at: now, sentAt: null });
    return structuredClone(d.next);
  }

  async addNotice(id: string, kind: NoticeKind, at: number): Promise<void> {
    this.#notices.push({ id: randomUUID(), accountId: id, kind, at, sentAt: null });
  }

  async rehash(id: string, phc: string, now: number): Promise<void> {
    const r = this.#rows.get(id);
    if (r && r.status !== 'REMOVED') Object.assign(r, { passwordPhc: phc, updatedAt: now });
  }

  async markBreachChecked(id: string, at: number, breached: boolean): Promise<void> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED') return;
    r.breachCheckedAt = at;
    if (breached) r.passwordChangeRequired = true;
    r.updatedAt = at;
  }

  async createLoginStep(i: { id: string; accountId: string; tokenHash: Buffer; aud: AdminAud; pairRef: string; createdAt: number; expiresAt: number; knownSource?: boolean }): Promise<void> {
    this.#steps.push({ id: i.id, accountId: i.accountId, tokenHash: i.tokenHash.toString('hex'), aud: i.aud, pairRef: i.pairRef, createdAt: i.createdAt, expiresAt: i.expiresAt, usedAt: null, knownSource: i.knownSource === true, passwordOnlyNoticedAt: null });
  }

  async isKnownSource(accountId: string, pairRef: string, since: number): Promise<boolean> {
    const at = this.#known.get(`${accountId}|${pairRef}`);
    return at !== undefined && at >= since;
  }

  async recordLoginSuccess(id: string, at: number): Promise<void> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED') return;
    Object.assign(r, { failedAttempts: 0, secondFactorFailures: 0, passwordFailureTotal: 0, lastLoginAt: at, updatedAt: at });
  }

  // ── TOTP와 2단계(BOT-120) ──
  /** 시험용: 시드 암호문을 바로 바꾼다(I-T41) */
  setTotpSeedEnc(id: string, blob: Buffer): void {
    const r = this.#rows.get(id);
    if (r) r.totpSeedEnc = Buffer.from(blob);
  }

  /** 시험용: 그 계정의 복구 코드 행 */
  recoveryCodes(id: string): { id: string; phc: string }[] {
    return this.#recovery.filter((c) => c.accountId === id).map((c) => ({ id: c.id, phc: c.phc }));
  }

  /** 시험용: 그 계정의 관리 세션 행 */
  sessions(id: string): SessionRow[] {
    return this.#sessions.filter((s) => s.accountId === id).map((s) => ({ ...s }));
  }

  /** 시험용: 적은 세션 종료 사건 */
  terminatedEvents(): { accountId: string; sessionId: string; reason: string }[] {
    return this.#terminated.map((e) => ({ ...e }));
  }

  async findLoginById(id: string): Promise<(AdminLoginAccount & { email: string; promoterId: string | null; displayName: string | null }) | null> {
    const r = this.#rows.get(id);
    return r && r.status !== 'REMOVED' ? { ...this.#loginView(r), email: r.email, promoterId: r.promoterId, displayName: r.displayName } : null;
  }

  async getTotp(id: string): Promise<AdminTotpState | null> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED') return null;
    return {
      email: r.email,
      seedEnc: r.totpSeedEnc && Buffer.from(r.totpSeedEnc),
      pendingEnc: r.totpPendingEnc && Buffer.from(r.totpPendingEnc),
      lastStep: r.totpLastStep,
      pendingSessionId: r.totpPendingSessionId,
      pendingFailures: r.totpPendingFailures,
    };
  }

  async setTotpPending(id: string, enc: Buffer, now: number, sessionId?: string | null): Promise<boolean> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED') return false;
    Object.assign(r, { totpPendingEnc: Buffer.from(enc), totpPendingSessionId: sessionId ?? null, totpPendingFailures: 0, updatedAt: now });
    return true;
  }

  async confirmTotp(id: string, i: { seedEnc: Buffer; step: number; recoveryPhcs: string[]; now: number }): Promise<boolean> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED' || !r.totpPendingEnc || !r.totpPendingEnc.equals(i.seedEnc)) return false;
    Object.assign(r, { totpSeedEnc: Buffer.from(i.seedEnc), totpPendingEnc: null, totpPendingSessionId: null, totpPendingFailures: 0, totpLastStep: i.step, updatedAt: i.now });
    for (let k = this.#recovery.length - 1; k >= 0; k--) if (this.#recovery[k]!.accountId === id) this.#recovery.splice(k, 1);
    for (const phc of i.recoveryPhcs) this.#recovery.push({ id: randomUUID(), accountId: id, phc });
    return true;
  }

  async confirmTotpForSession(i: { accountId: string; sessionId: string; seedEnc: Buffer; step: number; recoveryPhcs: string[]; now: number }): Promise<boolean> {
    const r = this.#rows.get(i.accountId);
    if (!r || r.status === 'REMOVED' || !r.totpPendingEnc || r.totpPendingSessionId !== i.sessionId || !r.totpPendingEnc.equals(i.seedEnc)) return false;
    Object.assign(r, { totpSeedEnc: Buffer.from(i.seedEnc), totpPendingEnc: null, totpPendingSessionId: null, totpPendingFailures: 0, totpLastStep: i.step, updatedAt: i.now });
    for (let k = this.#recovery.length - 1; k >= 0; k--) if (this.#recovery[k]!.accountId === i.accountId) this.#recovery.splice(k, 1);
    for (const phc of i.recoveryPhcs) this.#recovery.push({ id: randomUUID(), accountId: i.accountId, phc });
    return true;
  }

  async recordTotpPendingFailure(accountId: string, sessionId: string, limit: number, now: number): Promise<{ failures: number; invalidated: boolean }> {
    const r = this.#rows.get(accountId);
    if (!r || r.status === 'REMOVED' || r.totpPendingSessionId !== sessionId) return { failures: 0, invalidated: true };
    r.totpPendingFailures += 1;
    r.updatedAt = now;
    if (r.totpPendingFailures > limit) {
      Object.assign(r, { totpPendingEnc: null, totpPendingSessionId: null, totpPendingFailures: 0 });
      return { failures: limit + 1, invalidated: true };
    }
    return { failures: r.totpPendingFailures, invalidated: false };
  }

  async replaceRecoveryCodes(id: string, recoveryPhcs: string[], now: number): Promise<boolean> {
    const r = this.#rows.get(id);
    if (!r || r.status === 'REMOVED') return false;
    for (let k = this.#recovery.length - 1; k >= 0; k--) if (this.#recovery[k]!.accountId === id) this.#recovery.splice(k, 1);
    for (const phc of recoveryPhcs) this.#recovery.push({ id: randomUUID(), accountId: id, phc });
    r.updatedAt = now;
    return true;
  }

  async recordTotpStep(id: string, step: number, now: number): Promise<boolean> {
    const r = this.#rows.get(id);
    if (!r || (r.totpLastStep !== null && r.totpLastStep >= step)) return false;
    Object.assign(r, { totpLastStep: step, updatedAt: now });
    return true;
  }

  async listRecoveryCodes(id: string): Promise<{ id: string; phc: string }[]> {
    return this.recoveryCodes(id);
  }

  async useRecoveryCode(rowId: string): Promise<boolean> {
    const k = this.#recovery.findIndex((c) => c.id === rowId);
    if (k < 0) return false;
    this.#recovery.splice(k, 1);
    return true;
  }

  async findLoginStep(tokenHash: Buffer): Promise<LoginStepRow | null> {
    const h = tokenHash.toString('hex');
    const s = this.#steps.find((x) => x.tokenHash === h);
    return s ? { id: s.id, accountId: s.accountId, aud: s.aud, pairRef: s.pairRef, createdAt: s.createdAt, expiresAt: s.expiresAt, usedAt: s.usedAt } : null;
  }

  async useLoginStep(id: string, at: number): Promise<boolean> {
    const s = this.#steps.find((x) => x.id === id);
    if (!s || s.usedAt !== null || s.passwordOnlyNoticedAt !== null || s.expiresAt <= at) return false;
    s.usedAt = at;
    return true;
  }

  async finishSecondStep(i: { id: string; accountId: string; aud: AdminAud; refreshHash: Buffer; refreshFamily: string; pairRef: string; createdAt: number; absoluteExpiresAt: number; idleExpiresAt: number; deviceLabel?: string | null }, limit: number, use: SecondStepUse): Promise<{ kind: 'DONE'; evicted: string[] } | { kind: 'CODE_USED' } | { kind: 'STEP_USED' }> {
    // 모두 되는지 먼저 보고 한꺼번에 쓴다(사이에 await가 없어 한 트랜잭션과 같다)
    const at = i.createdAt;
    const r = this.#rows.get(i.accountId);
    if (r?.status !== 'ACTIVE') return { kind: 'STEP_USED' };
    const code = use.code;
    const rc = code.kind === 'recovery' ? this.#recovery.findIndex((c) => c.id === code.rowId) : -1;
    if (code.kind === 'totp' ? !r || (r.totpLastStep !== null && r.totpLastStep >= code.step) : rc < 0) return { kind: 'CODE_USED' };
    const s = this.#steps.find((x) => x.id === use.stepId);
    if (!s || s.usedAt !== null || s.passwordOnlyNoticedAt !== null || s.expiresAt <= at) return { kind: 'STEP_USED' };
    if (code.kind === 'totp') Object.assign(r!, { totpLastStep: code.step, updatedAt: at });
    else this.#recovery.splice(rc, 1);
    s.usedAt = at;
    return { kind: 'DONE', ...this.#openSession(i, limit) };
  }

  async createSession(
    i: { id: string; accountId: string; aud: AdminAud; refreshHash: Buffer; refreshFamily: string; pairRef: string; createdAt: number; absoluteExpiresAt: number; idleExpiresAt: number; deviceLabel?: string | null },
    limit: number,
  ): Promise<{ evicted: string[] }> {
    return this.#openSession(i, limit);
  }

  #openSession(i: { id: string; accountId: string; aud: AdminAud; refreshHash: Buffer; refreshFamily: string; pairRef: string; createdAt: number; absoluteExpiresAt: number; idleExpiresAt: number; deviceLabel?: string | null }, limit: number): { evicted: string[] } {
    const now = i.createdAt;
    const live = this.#sessions.filter((s) => s.accountId === i.accountId && s.terminatedAt === null && s.idleExpiresAt > now && s.absoluteExpiresAt > now).sort((a, b) => a.idleExpiresAt - b.idleExpiresAt);
    const evicted: string[] = [];
    while (live.length >= limit) {
      const s = live.shift()!;
      Object.assign(s, { terminatedAt: now, terminationReason: 'DEVICE_LIMIT', deviceLabel: null });
      this.#terminated.push({ accountId: s.accountId, sessionId: s.id, reason: 'DEVICE_LIMIT' });
      evicted.push(s.id);
    }
    if (evicted.length > 0) this.#notices.push({ id: randomUUID(), accountId: i.accountId, kind: 'SESSION_LIMIT', at: now, sentAt: null });
    this.#issued.set(i.refreshHash.toString('hex'), { sessionId: i.id, refreshFamily: i.refreshFamily, expiresAt: i.absoluteExpiresAt });
    this.#sessions.push({ id: i.id, accountId: i.accountId, aud: i.aud, refreshHash: i.refreshHash.toString('hex'), prevRefreshHash: null, rotatedAt: null, refreshUsed: false, refreshFamily: i.refreshFamily, pairRef: i.pairRef, deviceLabel: i.deviceLabel ?? null, createdAt: i.createdAt, absoluteExpiresAt: i.absoluteExpiresAt, idleExpiresAt: i.idleExpiresAt, terminatedAt: null, terminationReason: null });
    return { evicted };
  }

  // ── 본인 해제 링크와 알림 발송(BOT-121) ──
  /** 시험용: 그 계정의 해제 링크 행(토큰 해시는 16진수) */
  unlockLinks(id: string): (UnlockLinkRow & { tokenHash: string })[] {
    return this.#links.filter((l) => l.accountId === id).map((l) => ({ ...l }));
  }

  async createUnlockLink(i: { id: string; accountId: string; tokenHash: Buffer; createdAt: number; expiresAt: number }): Promise<void> {
    for (const l of this.#links) if (l.accountId === i.accountId && l.usedAt === null && l.revokedAt === null) l.revokedAt = i.createdAt;
    this.#links.push({ id: i.id, accountId: i.accountId, tokenHash: i.tokenHash.toString('hex'), codeFailures: 0, createdAt: i.createdAt, expiresAt: i.expiresAt, usedAt: null, revokedAt: null });
  }

  async findUnlockLink(tokenHash: Buffer): Promise<UnlockLinkRow | null> {
    const h = tokenHash.toString('hex');
    const l = this.#links.find((x) => x.tokenHash === h);
    if (!l) return null;
    const { tokenHash: _t, ...row } = l;
    return { ...row };
  }

  async failUnlockCode(linkId: string): Promise<number> {
    const l = this.#links.find((x) => x.id === linkId);
    if (!l) return 0;
    l.codeFailures += 1;
    return l.codeFailures;
  }

  async useUnlockLink(linkId: string, accountId: string, now: number, fn: (cur: AccountLoginState) => AccountLoginState | null, notice: NoticeKind): Promise<boolean> {
    const l = this.#links.find((x) => x.id === linkId);
    const r = this.#rows.get(accountId);
    if (!l || !r || l.accountId !== accountId || l.usedAt !== null || l.revokedAt !== null || r.status === 'REMOVED') return false;
    const next = fn(this.#loginView(r).state);
    if (!next) return false;
    l.usedAt = now;
    Object.assign(r, structuredClone(next), { updatedAt: now });
    this.#notices.push({ id: randomUUID(), accountId, kind: notice, at: now, sentAt: null });
    return true;
  }

  async dispatchNotices(limit: number, now: number, handle: (n: PendingNotice) => Promise<'SENT' | 'CLOSE' | 'KEEP'>): Promise<{ done: number; failed: number }> {
    let done = 0;
    let failed = 0;
    for (const n of this.#notices.filter((x) => x.sentAt === null && (x.nextAttemptAt === undefined || x.nextAttemptAt <= now)).slice(0, limit)) {
      let r: 'SENT' | 'CLOSE' | 'KEEP';
      try {
        r = await handle({ id: n.id, accountId: n.accountId, kind: n.kind, createdAt: n.at });
      } catch {
        r = 'KEEP';
      }
      if (r === 'KEEP') {
        failed++;
        n.attempts = (n.attempts ?? 0) + 1;
        n.nextAttemptAt = now + Math.min(60 * 60_000, 60_000 * 2 ** (n.attempts - 1));
        continue;
      }
      n.sentAt = now;
      done++;
    }
    return { done, failed };
  }

  // ── 비밀번호만 맞은 로그인·세션(BOT-123) ──
  async findSession(sessionId: string): Promise<AdminSessionRow | null> {
    const s = this.#sessions.find((x) => x.id === sessionId);
    return s ? { id: s.id, accountId: s.accountId, aud: s.aud, pairRef: s.pairRef, absoluteExpiresAt: s.absoluteExpiresAt, idleExpiresAt: s.idleExpiresAt, terminatedAt: s.terminatedAt } : null;
  }

  async terminateOtherSessions(accountId: string, keepSessionId: string, reason: 'PASSWORD_CHANGED', now: number): Promise<string[]> {
    const ended: string[] = [];
    for (const s of this.#sessions) {
      if (s.accountId !== accountId || s.id === keepSessionId || s.terminatedAt !== null) continue;
      Object.assign(s, { terminatedAt: now, terminationReason: reason, deviceLabel: null });
      this.#terminated.push({ accountId, sessionId: s.id, reason });
      ended.push(s.id);
    }
    return ended;
  }

  // ── 패스키와 재인증 기록(BOT-122) ──
  /** 시험용: 그 계정의 재인증 기록(발급 차례) */
  reauthRecords(accountId: string): (AdminReauthRecord & { usedAt: number | null })[] {
    return this.#reauths.filter((r) => r.accountId === accountId).map((r) => ({ ...r, factors: [...r.factors] }));
  }

  async listPasskeys(accountId: string): Promise<AdminPasskeyRow[]> {
    return this.#passkeys.filter((p) => p.accountId === accountId).map(clonePasskey);
  }

  async findPasskeyByCredential(credentialId: Buffer): Promise<AdminPasskeyRow | null> {
    const p = this.#passkeys.find((x) => x.credentialId.equals(credentialId));
    return p ? clonePasskey(p) : null;
  }

  async addPasskey(row: AdminPasskeyRow, limit: number, now: number): Promise<'ADDED' | 'LIMIT' | 'EXISTS' | 'NOT_ACTIVE'> {
    const r = this.#rows.get(row.accountId);
    if (!r || r.status !== 'ACTIVE') return 'NOT_ACTIVE';
    if (this.#passkeys.filter((p) => p.accountId === row.accountId).length >= limit) return 'LIMIT';
    if (this.#passkeys.some((p) => p.credentialId.equals(row.credentialId))) return 'EXISTS';
    this.#passkeys.push(clonePasskey(row));
    this.#notices.push({ id: randomUUID(), accountId: row.accountId, kind: 'PASSKEY_ADDED', at: now, sentAt: null });
    return 'ADDED';
  }

  async removePasskey(accountId: string, passkeyId: string, keepOne: readonly AdminRole[], now: number): Promise<'REMOVED' | 'NOT_FOUND' | 'LAST'> {
    // PostgreSQL 저장소와 같게: 계정 행이 없거나 그 계정의 패스키가 아니면 NOT_FOUND
    const account = this.#rows.get(accountId);
    const k = this.#passkeys.findIndex((p) => p.id === passkeyId && p.accountId === accountId);
    if (!account || k < 0) return 'NOT_FOUND';
    if (keepOne.includes(account.role) && this.#passkeys.filter((p) => p.accountId === accountId).length <= 1) return 'LAST';
    this.#passkeys.splice(k, 1);
    this.#notices.push({ id: randomUUID(), accountId, kind: 'PASSKEY_REMOVED', at: now, sentAt: null });
    return 'REMOVED';
  }

  async recordPasskeyUse(id: string, expected: number, next: number, backedUp: boolean, at: number): Promise<boolean> {
    const p = this.#passkeys.find((x) => x.id === id);
    if (!p || p.signCount !== expected) return false;
    Object.assign(p, { signCount: next, backedUp, lastUsedAt: at });
    return true;
  }

  async recordReauth(r: AdminReauthRecord): Promise<void> {
    this.#reauths.push({ ...r, factors: [...r.factors], usedAt: null });
  }

  async useReauth(jti: string, accountId: string, sessionId: string, act: ReauthAct, now: number): Promise<ReauthFactor[] | null> {
    const r = this.#reauths.find((x) => x.jti === jti && x.accountId === accountId && x.sessionId === sessionId && x.act === act);
    if (!r || r.usedAt !== null || r.expiresAt <= now) return null;
    r.usedAt = now;
    return [...r.factors];
  }

  async peekReauth(jti: string, accountId: string, sessionId: string, act: ReauthAct, now: number): Promise<ReauthFactor[] | null> {
    const r = this.#reauths.find((x) => x.jti === jti && x.accountId === accountId && x.sessionId === sessionId && x.act === act);
    if (!r || r.usedAt !== null || r.expiresAt <= now) return null;
    return [...r.factors];
  }

  async purgeReauths(before: number): Promise<number> {
    let n = 0;
    for (let k = this.#reauths.length - 1; k >= 0; k--) {
      if (this.#reauths[k]!.issuedAt < before) {
        this.#reauths.splice(k, 1);
        n++;
      }
    }
    return n;
  }

  // ── 관리 계정 관리(BOT-150) ──
  #managed(r: Row): ManagedAccount {
    return {
      id: r.id,
      role: r.role,
      promoterId: r.promoterId,
      status: r.status,
      email: r.status === 'REMOVED' ? null : r.email,
      displayName: r.displayName,
      inviteExpiresAt: r.inviteExpiresAt,
      lastLoginAt: r.lastLoginAt,
      removedAt: r.removedAt,
      version: r.version,
      totpEnrolled: r.totpSeedEnc !== null,
      lockKind: r.lockKind,
      lockReason: r.lockReason,
      lockedUntil: r.lockedUntil,
      designations: this.#liveDesignations(r.id),
      passkeyCount: this.#passkeys.filter((p) => p.accountId === r.id).length,
    };
  }

  #liveDesignations(id: string): DesignationKind[] {
    const live = new Set(this.#designations.filter((d) => d.accountId === id && d.revokedAt === null).map((d) => d.kind));
    return DESIGNATION_KINDS.filter((k) => live.has(k));
  }

  #designationsOf(id: string, since: number): { live: DesignationKind[]; revoked: { kind: DesignationKind; revokedAt: number }[] } {
    const revoked = this.#designations
      .filter((d) => d.accountId === id && d.revokedAt !== null && d.revokedAt > since)
      .sort((a, b) => (a.revokedAt! - b.revokedAt!) || (a.kind < b.kind ? -1 : 1))
      .map((d) => ({ kind: d.kind, revokedAt: d.revokedAt! }));
    return { live: this.#liveDesignations(id), revoked };
  }

  async designationsOf(accountId: string, since: number): Promise<{ status: AdminStatus | null; live: DesignationKind[]; revoked: { kind: DesignationKind; revokedAt: number }[] }> {
    return { status: this.#rows.get(accountId)?.status ?? null, ...this.#designationsOf(accountId, since) };
  }

  /** 관리 트랜잭션을 차례로 세운다(Drizzle의 행 잠금과 같은 효과). 던지면 그 트랜잭션이 바꾼 것만 거꾸로 되돌린다(재검토 2026-11-05) */
  #manageQueue: Promise<unknown> = Promise.resolve();

  async manageTransaction<T>(fn: (tx: AdminManagementTx) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const undo: (() => void)[] = [];
      try {
        return await fn(this.#manageTx(undo));
      } catch (e) {
        for (const u of undo.reverse()) u();
        throw e;
      }
    };
    const p = this.#manageQueue.then(run, run);
    this.#manageQueue = p.catch(() => undefined);
    return p;
  }

  #manageTx(undo: (() => void)[]): AdminManagementTx {
    /** 계정 행을 바꾸고 판을 올린다. 되돌릴 때 바꾸기 전 칸으로 */
    const patch = (id: string, change: Partial<Row>, now: number) => {
      const r = this.#rows.get(id)!;
      // 얕게 떠 두고 제자리에 되돌린다: 행 객체를 갈아 끼우지 않고(큐 밖에서 쥔 쪽이 버려진 객체에 쓰지 않게) Buffer 칸도 그대로다(재검토 2026-11-05)
      const before = { ...r, recentLockAt: [...r.recentLockAt] };
      Object.assign(r, change, { version: r.version + 1, updatedAt: now });
      undo.push(() => Object.assign(r, before));
    };
    /** 배열에서 조건에 맞는 것을 빼고, 되돌릴 때 제자리에 다시 넣는다 */
    const drop = <X>(arr: X[], keep: (x: X) => boolean) => {
      const gone: [number, X][] = [];
      for (let k = arr.length - 1; k >= 0; k--) if (!keep(arr[k]!)) gone.push([k, arr.splice(k, 1)[0]!]);
      undo.push(() => {
        for (const [k, x] of gone.reverse()) arr.splice(k, 0, x);
      });
    };
    return {
      findRequest: async (id) => {
        const r = this.#requests.get(id);
        return r ? { kind: r.kind, accountId: r.accountId, result: r.result } : null;
      },
      recordRequest: async (r) => {
        this.#requests.set(r.requestId, { kind: r.kind, accountId: r.accountId, result: r.result, at: r.at });
        undo.push(() => this.#requests.delete(r.requestId));
      },
      readAccount: async (id) => {
        const r = this.#rows.get(id);
        return r ? { ...this.#managed(r), designations: [] } : null;
      },
      lockAccount: async (id) => {
        const r = this.#rows.get(id);
        return r ? { ...this.#managed(r), designations: [] } : null;
      },
      lockPartnerAdmins: async (promoterId) =>
        [...this.#rows.values()]
          .filter((r) => r.role === 'partner_admin' && r.promoterId === promoterId && r.status !== 'REMOVED')
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .map((r) => ({ ...this.#managed(r), designations: [] })),
      insertInvited: async (i) => {
        if ([...this.#rows.values()].some((r) => r.status !== 'REMOVED' && r.email === i.email)) return false;
        this.create({ id: i.id, role: i.role, email: i.email, status: 'INVITED', promoterId: i.promoterId, displayName: i.displayName, now: i.now });
        undo.push(() => this.#rows.delete(i.id));
        return true;
      },
      setRole: async (id, role, now) => patch(id, { role }, now),
      resetInvite: async (id, now) => patch(id, { status: 'INVITED', inviteTokenHash: null, inviteExpiresAt: null, inviteStepHash: null, inviteStepExpiresAt: null, inviteStepStage: null, inviteStepCodeFailures: 0, invitationAcceptedAt: null }, now),
      wipeCredentials: async (id, now) => {
        patch(id, { status: 'INVITED', passwordPhc: null, totpSeedEnc: null, totpPendingEnc: null, totpPendingSessionId: null, totpPendingFailures: 0, totpLastStep: null, passwordChangeRequired: false, breachCheckedAt: null, inviteTokenHash: null, inviteExpiresAt: null, inviteStepHash: null, inviteStepExpiresAt: null, inviteStepStage: null, inviteStepCodeFailures: 0, invitationAcceptedAt: null, ...structuredClone(FRESH_LOGIN_STATE) }, now);
        drop(this.#recovery, (c) => c.accountId !== id);
        // 패스키도 지운다(수락 때 새로 등록한다, ASVS 6.4.4, BOT-122)
        drop(this.#passkeys, (p) => p.accountId !== id);
      },
      markRemoved: async (id, now) => {
        patch(
          id,
          {
            status: 'REMOVED',
            removedAt: now,
            email: null as unknown as string,
            displayName: null,
            passwordPhc: null,
            totpSeedEnc: null,
            totpPendingEnc: null,
            totpPendingSessionId: null,
            totpPendingFailures: 0,
            totpLastStep: null,
            inviteTokenHash: null,
            inviteExpiresAt: null,
            inviteStepHash: null,
            inviteStepExpiresAt: null,
            inviteStepStage: null,
            inviteStepCodeFailures: 0,
            invitationAcceptedAt: null,
            lastLoginAt: null,
            breachCheckedAt: null,
            passwordChangeRequired: false,
            ...structuredClone(FRESH_LOGIN_STATE),
          },
          now,
        );
        drop(this.#recovery, (c) => c.accountId !== id);
        drop(this.#passkeys, (p) => p.accountId !== id);
        drop(this.#links, (l) => l.accountId !== id);
        drop(this.#steps, (x) => x.accountId !== id);
        const known = [...this.#known.entries()].filter(([k]) => k.startsWith(`${id}|`));
        for (const [k] of known) this.#known.delete(k);
        undo.push(() => {
          for (const [k, v] of known) this.#known.set(k, v);
        });
      },
      endAllSessions: async (id, reason, now) => {
        const ended: string[] = [];
        for (const s of this.#sessions) {
          if (s.accountId !== id || s.terminatedAt !== null) continue;
          const before = { terminatedAt: s.terminatedAt, terminationReason: s.terminationReason };
          Object.assign(s, { terminatedAt: now, terminationReason: reason, deviceLabel: null });
          const ev = { accountId: id, sessionId: s.id, reason };
          this.#terminated.push(ev);
          undo.push(() => {
            Object.assign(s, before);
            this.#terminated.splice(this.#terminated.indexOf(ev), 1);
          });
          ended.push(s.id);
        }
        return ended.sort();
      },
      endSession: async (id, sessionId, now) => {
        const s = this.#sessions.find((x) => x.id === sessionId && x.accountId === id);
        if (!s) return 'NOT_FOUND';
        if (s.terminatedAt !== null) return 'ALREADY';
        const before = { terminatedAt: s.terminatedAt, terminationReason: s.terminationReason };
        Object.assign(s, { terminatedAt: now, terminationReason: 'ADMIN_FORCE', deviceLabel: null });
        const ev = { accountId: id, sessionId: s.id, reason: 'ADMIN_FORCE' };
        this.#terminated.push(ev);
        undo.push(() => {
          Object.assign(s, before);
          this.#terminated.splice(this.#terminated.indexOf(ev), 1);
        });
        return 'OK';
      },
      addNotice: async (id, kind, now) => {
        const n = { id: randomUUID(), accountId: id, kind, at: now, sentAt: null };
        this.#notices.push(n);
        undo.push(() => this.#notices.splice(this.#notices.indexOf(n), 1));
      },
      designationsFor: async (id, since) => this.#designationsOf(id, since),
      insertDesignation: async (i) => {
        const d = { id: i.id, accountId: i.accountId, kind: i.kind, basis: i.basis, by: i.by, at: i.now, revokedAt: null };
        this.#designations.push(d);
        undo.push(() => this.#designations.splice(this.#designations.indexOf(d), 1));
      },
      revokeDesignations: async (id, kinds, now) => {
        const done: DesignationKind[] = [];
        for (const d of this.#designations) {
          if (d.accountId !== id || d.revokedAt !== null || !kinds.includes(d.kind)) continue;
          d.revokedAt = now;
          undo.push(() => {
            d.revokedAt = null;
          });
          done.push(d.kind);
        }
        return done;
      },
    };
  }

  async getManaged(id: string): Promise<ManagedAccount | null> {
    const r = this.#rows.get(id);
    return r ? this.#managed(r) : null;
  }

  async listManaged(q: { roles: readonly AdminRole[]; promoterId?: string; status?: AdminStatus; excludeRemoved?: boolean; after?: { lastLoginAt: number | null; id: string }; offset?: number; limit: number; now: number }): Promise<ManagedAccount[]> {
    const shown = (r: Row): AdminStatus => (r.status === 'INVITED' && r.inviteExpiresAt !== null && r.inviteExpiresAt <= q.now ? 'INVITE_EXPIRED' : r.status);
    // 마지막 접속이 늦은 순(없으면 뒤), 같으면 ID 순
    const key = (r: { lastLoginAt: number | null; id: string }) => [r.lastLoginAt === null ? 1 : 0, -(r.lastLoginAt ?? 0), r.id] as const;
    const cmp = (a: { lastLoginAt: number | null; id: string }, b: { lastLoginAt: number | null; id: string }) => {
      const x = key(a);
      const y = key(b);
      return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
    };
    return [...this.#rows.values()]
      .filter((r) => q.roles.includes(r.role) && (!q.promoterId || r.promoterId === q.promoterId) && (!q.status || shown(r) === q.status) && (!q.excludeRemoved || r.status !== 'REMOVED'))
      .filter((r) => !q.after || cmp(r, q.after) > 0)
      .sort(cmp)
      .slice(q.offset ?? 0, (q.offset ?? 0) + q.limit)
      .map((r) => this.#managed(r));
  }

  async liveSessions(id: string, now: number): Promise<{ id: string; pairRef: string; deviceLabel: string | null; createdAt: number; idleExpiresAt: number }[]> {
    return this.#sessions
      .filter((s) => s.accountId === id && s.terminatedAt === null && s.idleExpiresAt > now && s.absoluteExpiresAt > now)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((s) => ({ id: s.id, pairRef: s.pairRef, deviceLabel: s.deviceLabel, createdAt: s.createdAt, idleExpiresAt: s.idleExpiresAt }));
  }

  async endDeviceSessions(i: { accountId: string; currentSessionId: string; targetSessionId: string; now: number; reauth?: { jti: string; accountId: string; sessionId: string } }): Promise<{ kind: 'OK'; ended: string[] } | { kind: 'NOT_FOUND' } | { kind: 'REAUTH_REQUIRED' }> {
    const live = (s: SessionRow) => s.accountId === i.accountId && s.terminatedAt === null && s.idleExpiresAt > i.now && s.absoluteExpiresAt > i.now;
    const current = this.#sessions.find((s) => s.id === i.currentSessionId && live(s));
    const target = this.#sessions.find((s) => s.id === i.targetSessionId && live(s));
    if (!current || !target) return { kind: 'NOT_FOUND' };
    const ids = this.#sessions
      .filter((s) => live(s) && s.pairRef === target.pairRef && (target.pairRef !== current.pairRef || s.id !== current.id))
      .map((s) => s.id)
      .sort();
    if (ids.length === 0) return { kind: 'NOT_FOUND' };
    if (i.reauth && !(await this.useReauth(i.reauth.jti, i.reauth.accountId, i.reauth.sessionId, 'ACCOUNT_SECURITY', i.now))) return { kind: 'REAUTH_REQUIRED' };
    for (const id of ids) {
      const s = this.#sessions.find((x) => x.id === id)!;
      Object.assign(s, { terminatedAt: i.now, terminationReason: 'LOGOUT', deviceLabel: null });
      this.#terminated.push({ accountId: i.accountId, sessionId: id, reason: 'LOGOUT' });
    }
    return { kind: 'OK', ended: ids };
  }

  async setInviteToken(id: string, tokenHash: Buffer, expiresAt: number, now: number): Promise<boolean> {
    const r = this.#rows.get(id);
    if (!r || r.status !== 'INVITED') return false;
    Object.assign(r, { inviteTokenHash: Buffer.from(tokenHash), inviteExpiresAt: expiresAt, updatedAt: now });
    return true;
  }

  async expireInvites(now: number): Promise<number> {
    let n = 0;
    for (const r of this.#rows.values()) {
      if (r.status === 'INVITED' && r.inviteExpiresAt !== null && r.inviteExpiresAt <= now) {
        Object.assign(r, { status: 'INVITE_EXPIRED', inviteTokenHash: null, inviteStepHash: null, inviteStepExpiresAt: null, inviteStepStage: null, inviteStepCodeFailures: 0, invitationAcceptedAt: null, updatedAt: now });
        n++;
      }
    }
    return n;
  }

  async purgeRequests(before: number): Promise<number> {
    let n = 0;
    for (const [k, v] of this.#requests) if (v.at < before) (this.#requests.delete(k), n++);
    return n;
  }

  // ── 토큰 갱신과 로그아웃(BOT-130) ──
  /** 갱신 트랜잭션을 차례로 세운다(Drizzle의 세션 행 잠금과 같은 효과). 던지면 그 트랜잭션이 바꾼 세션 칸·발급 해시·사건만 거꾸로 되돌린다(재검토 2026-11-05) */
  #refreshQueue: Promise<unknown> = Promise.resolve();

  async refreshTransaction<T>(fn: (tx: AdminRefreshTx) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const undo: (() => void)[] = [];
      try {
        return await fn(this.#refreshTx(undo));
      } catch (e) {
        for (const u of undo.reverse()) u();
        throw e;
      }
    };
    const p = this.#refreshQueue.then(run, run);
    this.#refreshQueue = p.catch(() => undefined);
    return p;
  }

  #refreshTx(undo: (() => void)[]): AdminRefreshTx {
    /** 세션 행의 칸을 바꾸고, 되돌릴 때 그 칸만 앞 값으로 */
    const patch = (s: SessionRow, change: Partial<SessionRow>) => {
      const prev = Object.fromEntries(Object.keys(change).map((k) => [k, s[k as keyof SessionRow]])) as Partial<SessionRow>;
      Object.assign(s, change);
      undo.push(() => Object.assign(s, prev));
    };
    return {
      findByRefreshHash: async (hash): Promise<AdminRefreshRow | null> => {
        const h = hash.toString('hex');
        const cur = this.#sessions.find((x) => x.refreshHash === h || x.prevRefreshHash === h);
        const past = cur ? undefined : this.#issued.get(h);
        const s = cur ?? (past ? this.#sessions.find((x) => x.id === past.sessionId) : undefined);
        if (!s) return null;
        const match = cur ? (cur.refreshHash === h ? 'current' : 'previous') : 'history';
        return { id: s.id, accountId: s.accountId, aud: s.aud, refreshFamily: s.refreshFamily, absoluteExpiresAt: s.absoluteExpiresAt, idleExpiresAt: s.idleExpiresAt, terminatedAt: s.terminatedAt, match, rotatedAt: s.rotatedAt, refreshUsed: s.refreshUsed };
      },
      accountOf: async (id) => {
        const r = this.#rows.get(id);
        return r ? { status: r.status, role: r.role, passwordChangeRequired: r.passwordChangeRequired } : null;
      },
      familySessions: async (family) => this.#sessions.filter((x) => x.refreshFamily === family && x.terminatedAt === null).map((x) => x.id),
      terminateSessions: async (ids, reason, now) => {
        for (const id of [...ids].sort()) {
          const s = this.#sessions.find((x) => x.id === id);
          if (!s || s.terminatedAt !== null) continue;
          patch(s, { terminatedAt: now, terminationReason: reason, deviceLabel: null });
          const ev = { accountId: s.accountId, sessionId: s.id, reason };
          this.#terminated.push(ev);
          undo.push(() => this.#terminated.splice(this.#terminated.indexOf(ev), 1));
        }
      },
      rotateRefresh: async (id, hash, now, idleExpiresAt) => {
        const s = this.#sessions.find((x) => x.id === id)!;
        patch(s, { prevRefreshHash: s.refreshHash, refreshHash: hash.toString('hex'), rotatedAt: now, refreshUsed: false, idleExpiresAt });
      },
      setRefreshHash: async (id, hash) => {
        patch(this.#sessions.find((x) => x.id === id)!, { refreshHash: hash.toString('hex'), prevRefreshHash: null, refreshUsed: true });
      },
      recordRefreshHash: async (r) => {
        const h = r.hash.toString('hex');
        const had = this.#issued.get(h);
        this.#issued.set(h, { sessionId: r.sessionId, refreshFamily: r.refreshFamily, expiresAt: r.expiresAt });
        undo.push(() => (had ? this.#issued.set(h, had) : this.#issued.delete(h)));
      },
    };
  }

  async endSession(accountId: string, sessionId: string, reason: 'LOGOUT', now: number): Promise<boolean> {
    const s = this.#sessions.find((x) => x.id === sessionId && x.accountId === accountId && x.terminatedAt === null);
    if (!s) return false;
    this.#end([s.id], reason, now);
    return true;
  }

  async purgeRefreshHashes(before: number): Promise<number> {
    let n = 0;
    for (const [h, v] of this.#issued) if (v.expiresAt < before) (this.#issued.delete(h), n++);
    return n;
  }

  #end(ids: string[], reason: AdminSessionEndReason, now: number): void {
    for (const id of [...ids].sort()) {
      const s = this.#sessions.find((x) => x.id === id);
      if (!s || s.terminatedAt !== null) continue;
      Object.assign(s, { terminatedAt: now, terminationReason: reason, deviceLabel: null });
      this.#terminated.push({ accountId: s.accountId, sessionId: s.id, reason });
    }
  }

  async touchKnownSource(accountId: string, pairRef: string, at: number): Promise<void> {
    this.#known.set(`${accountId}|${pairRef}`, at);
  }

  async purgeKnownSources(before: number): Promise<number> {
    let n = 0;
    for (const [k, at] of this.#known) if (at < before) (this.#known.delete(k), n++);
    return n;
  }

  async purgeLoginSteps(before: number): Promise<number> {
    let n = 0;
    for (let i = this.#steps.length - 1; i >= 0; i--) if (this.#steps[i]!.createdAt < before) (this.#steps.splice(i, 1), n++);
    return n;
  }

  async findPasswordOnlySteps(createdBefore: number, createdAfter: number, limit: number): Promise<{ id: string; accountId: string }[]> {
    return this.#steps
      .filter((s) => s.createdAt <= createdBefore && s.createdAt > createdAfter && s.usedAt === null && !s.knownSource && s.passwordOnlyNoticedAt === null)
      .slice(0, limit)
      .map((s) => ({ id: s.id, accountId: s.accountId }));
  }

  async markPasswordOnly(stepId: string, accountId: string, now: number): Promise<boolean> {
    const s = this.#steps.find((x) => x.id === stepId);
    const r = this.#rows.get(accountId);
    if (!s || s.passwordOnlyNoticedAt !== null || s.usedAt !== null) return false;
    s.passwordOnlyNoticedAt = now;
    // 지운 계정은 본 것으로만 적고 알리지 않는다(Drizzle 저장소와 같다)
    if (!r || r.status === 'REMOVED') return false;
    // 그 단계 뒤에 같은 묶음에서 2단계까지 끝냈으면 알리지 않는다(Drizzle 저장소와 같다)
    const later = this.#known.get(`${accountId}|${s.pairRef}`);
    if (later !== undefined && later >= s.createdAt) return false;
    r.passwordChangeRequired = true;
    this.#notices.push({ id: randomUUID(), accountId, kind: 'PASSWORD_ONLY_LOGIN', at: now, sentAt: null });
    return true;
  }
}
