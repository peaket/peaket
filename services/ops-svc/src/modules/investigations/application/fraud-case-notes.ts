// 부수 효과(라벨·알림·잠금 풀기 등)가 실패했을 때 사건 기록에 메모 하나를 남긴다(F-04-13).
import { nextSeqOf, type FraudCaseEventRecord } from '../domain/investigation.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';

export const noteEvent = (seq: number, note: string, occurredAtMs: number): FraudCaseEventRecord => ({ seq, kind: 'NOTE', actorId: null, note, detail: { note }, occurredAtMs });

export async function noteCase(d: Pick<FraudActionsDeps, 'store' | 'now'>, caseId: string, note: string): Promise<void> {
  try {
    const c = await d.store.getCase(caseId);
    if (!c) return;
    const event = noteEvent(nextSeqOf(c), note, d.now());
    await d.store.updateCase({ ...c, version: c.version + 1 }, c.version, [event], {});
  } catch {
    // 부수 효과 실패 기록도 실패하면 다음 정비에 맡긴다
  }
}
