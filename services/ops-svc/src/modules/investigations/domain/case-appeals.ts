// 사건 기록에서 소명·이의·받은 사람의 진술을 모으고 저마다의 결정을 읽는다(ADR-0625). 순수 함수다.
import type { AppealVerdict } from '../../cases/index.js';
import type { FraudCaseRecord } from './investigation.js';

export interface CaseAppeal {
  readonly appealId: string;
  readonly accountId: string;
  /** 진술은 판단하지 않고 조사관이 참고만 한다(ADR-0173 결정 4) */
  readonly type: 'APPEAL' | 'OBJECTION' | 'HOLDER_STATEMENT';
  readonly receivedAtMs: number;
  /** 아직 결정되지 않았으면 null */
  readonly outcome: AppealVerdict | null;
}

/** 조치 결과가 나온 상태. 받은 사람의 진술은 이때 쓰임이 끝난다 */
const ACTIONED: ReadonlySet<string> = new Set(['ACTIONED', 'OBJECTED', 'CLEARED', 'REVERSED']);
const CLOSED: ReadonlySet<string> = new Set(['CLEARED', 'REVERSED']);

/** 낸 차례로 준다. 기한이 지나 닫힌 것은 없다 */
export function caseAppealsOf(c: Pick<FraudCaseRecord, 'events' | 'status'>): CaseAppeal[] {
  const all = new Map<string, CaseAppeal>();
  const decide = (type: CaseAppeal['type'], accountId: string, outcome: AppealVerdict): void => {
    for (const a of all.values()) if (a.type === type && a.accountId === accountId && !a.outcome) all.set(a.appealId, { ...a, outcome });
  };
  let lastAtMs = 0;
  for (const e of c.events) {
    lastAtMs = Math.max(lastAtMs, e.occurredAtMs);
    const detail = e.detail ?? {};
    const accountId = String(detail.accountId ?? '');
    if (e.kind === 'APPEAL_RECEIVED' || e.kind === 'OBJECTION_RECEIVED') {
      const appealId = String(detail.appealId ?? '');
      const type = e.kind === 'OBJECTION_RECEIVED' ? 'OBJECTION' : detail.party === 'HOLDER' ? 'HOLDER_STATEMENT' : 'APPEAL';
      if (appealId) all.set(appealId, { appealId, accountId, type, receivedAtMs: e.occurredAtMs, outcome: null });
    } else if (e.kind === 'APPEAL_DECIDED' || e.kind === 'OBJECTION_DECIDED') {
      const isObjection = e.kind === 'OBJECTION_DECIDED';
      // 조치 전 소명의 판단 이유는 조사 기록이라 팬에게 보내지 않는다. 이의의 이유만 그대로 보인다(POL-046 ⑦)
      decide(isObjection ? 'OBJECTION' : 'APPEAL', accountId, { result: detail.decision === 'ACCEPTED' ? 'ACCEPTED' : 'REJECTED', note: isObjection && typeof detail.reason === 'string' ? detail.reason : null, decidedAtMs: e.occurredAtMs });
    } else if (e.kind === 'MEMBER_REMOVED') {
      decide('APPEAL', accountId, { result: null, note: null, decidedAtMs: e.occurredAtMs });
    }
  }
  const ended: AppealVerdict = { result: null, note: null, decidedAtMs: lastAtMs };
  return [...all.values()].map((a) => (!a.outcome && (a.type === 'HOLDER_STATEMENT' ? ACTIONED : CLOSED).has(c.status) ? { ...a, outcome: ended } : a));
}
