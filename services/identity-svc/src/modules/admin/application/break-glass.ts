// 총괄(commander) 계정이 하나도 쓸 수 없을 때의 비상 길(ADR-0571 결정 4, docs/security/auth-controls.md §3.2 '모두 잠겼을 때', docs/runbooks/RB-44.md).
// 관리 계정 잠금은 저절로 풀리지 않고, 재초대는 다른 총괄이 해야 한다. 모두 잠기면 화면으로는 아무도 풀 수 없다.
// 두 가지만 한다. 둘 다 실행한 사람 혼자서는 계정을 가질 수 없게 한다.
//   unlockLink  로그인 실패로 잠긴 총괄의 해제 링크를 새로 만들어 돌려준다. 푸는 사람은 그 계정의 인증 앱 코드도 알아야 한다
//   invite      새 총괄을 초대한다. 링크는 초대한 주소의 메일로만 간다. 총괄이 한 명도 없는 첫 설치도 이 길이다
// 쓸 수 있는 총괄이 한 명이라도 있으면 거절한다(그 사람이 관제 화면에서 재초대한다).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { activeLock } from '../domain/login-rules.js';
import type { AdminManagementStore, AdminSecondStepStore, AdminUnlockStore, ManagedAccount } from '../domain/ports.js';
import { effectiveStatus, normalizeDisplayName, normalizeEmail } from './manage-admin-accounts.js';

export interface BreakGlassRecord {
  /** 인시던트 번호(RB-37·RB-44) */
  incident: string;
  /** 하는 사람과 허락한 사람. 달라야 한다 */
  requestedBy: string;
  approvedBy: string;
}
export type BreakGlassOutcome =
  | { kind: 'UNLOCK_LINK'; accountId: string; link: string; expiresAt: number }
  | { kind: 'INVITED'; accountId: string }
  | { kind: 'REFUSED'; reason: 'COMMANDER_AVAILABLE' | 'NOT_LOCKED' | 'EMAIL_IN_USE' | 'ALREADY_DONE' };

export class BreakGlassInputError extends Error {}

type Store = AdminManagementStore & AdminSecondStepStore & AdminUnlockStore;

const INCIDENT = /^[A-Za-z0-9-]{3,40}$/;
const PERSON = /^[A-Za-z0-9._-]{2,30}$/;

export class AdminBreakGlass {
  constructor(
    private readonly store: Store,
    private readonly o: { now(): number; opsOrigin: string; unlockLinkTtlMs: number },
  ) {}

  /** 총괄 목록과 지금 쓸 수 있는지. 상태를 보는 것만으로는 아무것도 바꾸지 않는다 */
  async commanders(): Promise<{ accountId: string; displayName: string | null; status: string; lock: 'NONE' | 'TIMED' | 'PROTECT'; usable: boolean }[]> {
    const now = this.o.now();
    return (await this.#commanders(now)).map((a) => {
      const lock = lockOf(a, now);
      const status = effectiveStatus(a, now);
      return { accountId: a.id, displayName: a.displayName, status, lock, usable: status === 'ACTIVE' && lock === 'NONE' };
    });
  }

  async unlockLink(accountId: string, by: BreakGlassRecord): Promise<BreakGlassOutcome> {
    const requestId = requestIdOf(by);
    const now = this.o.now();
    const all = await this.#commanders(now);
    if (all.some((a) => usable(a, now))) return { kind: 'REFUSED', reason: 'COMMANDER_AVAILABLE' };
    const target = all.find((a) => a.id === accountId);
    if (!target || target.status !== 'ACTIVE' || lockOf(target, now) !== 'TIMED') return { kind: 'REFUSED', reason: 'NOT_LOCKED' };
    if (!(await this.#record(requestId, 'UNLOCK_LINK', accountId, now))) return { kind: 'REFUSED', reason: 'ALREADY_DONE' };
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + this.o.unlockLinkTtlMs;
    await this.store.createUnlockLink({ id: randomUUID(), accountId, tokenHash: createHash('sha256').update(token).digest(), createdAt: now, expiresAt });
    return { kind: 'UNLOCK_LINK', accountId, link: `${this.o.opsOrigin.replace(/\/+$/, '')}/unlock#token=${token}`, expiresAt };
  }

  async invite(i: { email: string; displayName: string }, by: BreakGlassRecord): Promise<BreakGlassOutcome> {
    const requestId = requestIdOf(by);
    const email = normalizeEmail(i.email);
    const displayName = normalizeDisplayName(i.displayName);
    const now = this.o.now();
    if ((await this.#commanders(now)).some((a) => usable(a, now))) return { kind: 'REFUSED', reason: 'COMMANDER_AVAILABLE' };
    const id = randomUUID();
    return this.store.manageTransaction(async (tx): Promise<BreakGlassOutcome> => {
      if (await tx.findRequest(requestId)) return { kind: 'REFUSED', reason: 'ALREADY_DONE' };
      if (!(await tx.insertInvited({ id, role: 'commander', promoterId: null, email, displayName, now }))) return { kind: 'REFUSED', reason: 'EMAIL_IN_USE' };
      await tx.recordRequest({ requestId, kind: 'INVITE', accountId: id, result: 'OK', at: now });
      await tx.addNotice(id, 'INVITATION', now);
      return { kind: 'INVITED', accountId: id };
    });
  }

  async #commanders(now: number): Promise<ManagedAccount[]> {
    // 역할 목록에 총괄 하나만 넣는다. 100명을 넘는 총괄은 없다 [가정]
    return this.store.listManaged({ roles: ['commander'], excludeRemoved: true, limit: 100, now });
  }

  #record(requestId: string, kind: 'UNLOCK_LINK', accountId: string, now: number): Promise<boolean> {
    return this.store.manageTransaction(async (tx) => {
      if (await tx.findRequest(requestId)) return false;
      await tx.recordRequest({ requestId, kind, accountId, result: 'OK', at: now });
      return true;
    });
  }
}

const lockOf = (a: ManagedAccount, now: number): 'NONE' | 'TIMED' | 'PROTECT' => activeLock(a, now)?.kind ?? 'NONE';
const usable = (a: ManagedAccount, now: number): boolean => effectiveStatus(a, now) === 'ACTIVE' && lockOf(a, now) === 'NONE';

/** 멱등 기록의 열쇠에 인시던트와 두 사람을 함께 남긴다(admin_account_request, 30일). 오래 남기는 기록은 RB-44의 인시던트 문서다 */
function requestIdOf(by: BreakGlassRecord): string {
  if (!INCIDENT.test(by.incident)) throw new BreakGlassInputError('인시던트 번호는 영문·숫자·붙임표 3~40자다');
  if (!PERSON.test(by.requestedBy) || !PERSON.test(by.approvedBy)) throw new BreakGlassInputError('사람 이름은 영문·숫자·._- 2~30자다');
  if (by.requestedBy.toLowerCase() === by.approvedBy.toLowerCase()) throw new BreakGlassInputError('하는 사람과 허락한 사람이 같을 수 없다');
  return `break-glass:${by.incident}:${by.requestedBy}:${by.approvedBy}`;
}
