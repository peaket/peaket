// 사건 계정의 표 양도 잠금: 소명 요청 때 걸고, 인정·제외 때 풀고, 저장이 실패하면 되돌린다.
import { LOCK_MAX_MS, problem, type FraudCaseRecord } from '../domain/investigation.js';
import type { TransferLocks } from '../domain/ports.js';
import type { FraudActor, InvestigationsDeps } from './investigations.js';

export type LockResult = Awaited<ReturnType<TransferLocks['set']>>;

export class CaseTransferLocks {
  constructor(private readonly d: Pick<InvestigationsDeps, 'store' | 'locks'>) {}

  async #nextLockVersion(): Promise<number> {
    try {
      return await this.d.store.nextLockVersion();
    } catch {
      throw problem('dependency-unavailable', 503, '잠금 판을 만들지 못했습니다');
    }
  }

  async release(caseId: string, eventId: string, accountIds: readonly string[], actor: FraudActor): Promise<void> {
    const version = await this.#nextLockVersion();
    try {
      await this.d.locks.release({ caseId, eventId, accountIds, version, actedBy: actor.accountId });
    } catch {
      throw problem('dependency-unavailable', 503, '양도 잠금을 풀지 못했습니다');
    }
  }

  /** 저장이 실패해 되돌릴 때, 아직 잠겨 있어야 하는 계정만 다시 잠근다(다른 요청의 성공을 덮지 않는다) */
  async relock(caseId: string, released: readonly string[], actor: FraudActor, nowMs: number): Promise<void> {
    if (released.length === 0) return;
    try {
      const saved = await this.d.store.getCase(caseId);
      if (!saved || saved.status === 'CLEARED') return;
      const accounts = released.filter((id) => {
        const m = saved.members.find((x) => x.accountId === id && x.removedAtMs === null);
        return m !== undefined && m.appealResult !== 'ACCEPTED' && m.lockExpiresAtMs !== null && m.lockExpiresAtMs > nowMs;
      });
      if (accounts.length === 0) return;
      const expiries = accounts
        .map((id) => saved.members.find((x) => x.accountId === id)!.lockExpiresAtMs)
        .filter((x): x is number => x !== null);
      const expiresAtMs = expiries.length > 0 ? Math.max(...expiries) : nowMs + LOCK_MAX_MS;
      const version = await this.d.store.nextLockVersion();
      await this.d.locks.set({ caseId, eventId: saved.eventId, accountIds: accounts, version, expiresAtMs, actedBy: actor.accountId });
    } catch {
      // 보상 실패는 원래 오류를 가리지 않는다. 다음 요청이 같은 판으로 다시 시도한다
    }
  }

  /** 소명 대상 계정의 표 양도를 잠근다. 판을 만들거나 잠그지 못하면 503이다 */
  async lockForAppeal(caseId: string, eventId: string, accountIds: readonly string[], expiresAtMs: number, actor: FraudActor): Promise<{ version: number; result: LockResult }> {
    const version = await this.#nextLockVersion();
    try {
      return { version, result: await this.d.locks.set({ caseId, eventId, accountIds, version, expiresAtMs, actedBy: actor.accountId }) };
    } catch {
      throw problem('dependency-unavailable', 503, '양도 잠금을 걸지 못했습니다');
    }
  }

  /** 저장 실패 보상은 자기가 잡은 잠금보다 큰 새 판으로 풀고, 다른 요청이 이미 성공했으면 그 계정을 풀지 않는다(IR-02·IR-20) */
  async compensateAppeal(caseId: string, current: FraudCaseRecord, accountIds: readonly string[], actor: FraudActor): Promise<void> {
    let release = [...accountIds];
    try {
      const saved = await this.d.store.getCase(caseId);
      if (saved && saved.version !== current.version) {
        release = release.filter((id) => {
          const m = saved.members.find((x) => x.accountId === id && x.removedAtMs === null);
          return m === undefined || m.appealResult === 'NOT_REQUESTED';
        });
      }
    } catch {
      // 다시 읽지 못하면 요청한 계정을 그대로 풀어 본다
    }
    if (release.length === 0) return;
    let version: number;
    try {
      version = await this.d.store.nextLockVersion();
    } catch {
      return;
    }
    try {
      await this.d.locks.release({ caseId, eventId: current.eventId, accountIds: release, version, actedBy: actor.accountId });
    } catch {
      // 보상 실패는 원래 503으로 알린다
    }
  }
}
