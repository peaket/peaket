// F-04-12 사건 고치기 본문을 사건에 적용하는 셈. 저장·잠금·사본은 부르는 쪽이 한다.
import { addMembers, decideAppeals, nextSeqOf, problem, removeMembers, type FraudCaseEventRecord, type FraudCaseRecord } from '../domain/investigation.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AccountDecision = { accountId: string; decision: 'ACCEPTED' | 'REJECTED'; reason: string };

export interface CasePatchBody {
  addMembers?: { accountId: string; reason: string }[];
  removeMembers?: { accountId: string; reason: string }[];
  reasonCategory?: FraudCaseRecord['reasonCategory'];
  note?: string;
  investigatorOpinion?: string;
  appealDecisions?: AccountDecision[];
  objectionDecisions?: AccountDecision[];
}

/**
 * 사건 고치기 본문을 정해진 차례(계정 빼기 → 넣기 → 메모 → 의견 → 사유 범주 → 소명 판단)로 적용한다.
 * 차례가 사건 기록의 순번을 정하므로 바꾸지 않는다. 고칠 칸이 없으면 400이다
 */
export function applyCasePatch(
  current: FraudCaseRecord,
  body: CasePatchBody,
  actorId: string,
  nowMs: number,
): { next: FraudCaseRecord; events: FraudCaseEventRecord[]; lockReleases: string[]; label: 'HUMAN' | null } {
  let next = current;
  const events: FraudCaseEventRecord[] = [];
  const lockReleases: string[] = [];
  let label: 'HUMAN' | null = null;
  const absorb = (r: { next: FraudCaseRecord; events: FraudCaseEventRecord[] }): void => {
    const acted = r.events.map((e) => ({ ...e, actorId }));
    next = { ...r.next, events: [...r.next.events, ...acted] };
    events.push(...acted);
  };
  const addNote = (note: string, detail: Record<string, unknown>): void => {
    const event = { seq: nextSeqOf(next), kind: 'NOTE', actorId, note, detail, occurredAtMs: nowMs };
    events.push(event);
    next = { ...next, events: [...next.events, event] };
  };

  if (body.removeMembers && body.removeMembers.length > 0) {
    const r = removeMembers({ case: next, removals: body.removeMembers, nowMs });
    absorb(r);
    lockReleases.push(...r.lockReleases);
    if (r.next.outcomeLabel === 'HUMAN') label = 'HUMAN';
  }
  if (body.addMembers?.some((m) => !UUID.test(m.accountId))) throw problem('invalid-body', 400, '계정 번호가 틀렸습니다');
  if (body.addMembers && body.addMembers.length > 0) absorb(addMembers({ case: next, adds: body.addMembers, nowMs }));
  if (body.note !== undefined) addNote(body.note, { note: body.note });
  if (body.investigatorOpinion !== undefined) {
    next = { ...next, investigatorOpinion: body.investigatorOpinion };
    addNote('조사 의견 변경', { field: 'investigatorOpinion', value: body.investigatorOpinion });
  }
  if (body.reasonCategory !== undefined) {
    next = { ...next, reasonCategory: body.reasonCategory };
    addNote('사유 범주 변경', { field: 'reasonCategory', value: body.reasonCategory });
  }
  if (body.appealDecisions && body.appealDecisions.length > 0) {
    const r = decideAppeals({ case: next, decisions: body.appealDecisions, nowMs });
    absorb(r);
    lockReleases.push(...r.lockReleases);
    if (r.outcomeLabel === 'HUMAN') label = 'HUMAN';
  }
  if (events.length === 0) throw problem('invalid-body', 400, '고칠 칸이 없습니다');
  if (next.version === current.version) next = { ...next, version: current.version + 1 };
  return { next, events, lockReleases, label };
}
