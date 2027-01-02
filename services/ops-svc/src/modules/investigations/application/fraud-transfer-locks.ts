// 조치 단계의 양도 잠금 풀기와, 사건 쓰기가 겨뤄 졌을 때 다시 잠그기(F-04-13).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { ProblemError } from '@peaket/platform';
import { LOCK_MAX_MS, type FraudCaseRecord } from '../domain/investigation.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';

export async function releaseLocks(d: Pick<FraudActionsDeps, 'store' | 'locks'>, caseId: string, eventId: string, accounts: readonly string[], actorId: string, releaseReason: string): Promise<void> {
  if (accounts.length === 0) return;
  try {
    const version = await d.store.nextLockVersion();
    await d.locks.release({ caseId, eventId, accountIds: accounts, version, actedBy: actorId, releaseReason });
  } catch {
    throw new ProblemError({ type: 'dependency-unavailable', detail: '양도 잠금을 풀지 못했습니다' });
  }
}

export async function relock(d: Pick<FraudActionsDeps, 'store' | 'locks' | 'now'>, c: FraudCaseRecord, accounts: readonly string[], actorId: string): Promise<void> {
  if (accounts.length === 0) return;
  const expiries = accounts.map((id) => c.members.find((m) => m.accountId === id)?.lockExpiresAtMs).filter((x): x is number => x !== null && x !== undefined);
  const version = await d.store.nextLockVersion();
  await d.locks.set({ caseId: c.caseId, eventId: c.eventId, accountIds: accounts, version, expiresAtMs: expiries.length > 0 ? Math.max(...expiries) : d.now() + LOCK_MAX_MS, actedBy: actorId });
}
