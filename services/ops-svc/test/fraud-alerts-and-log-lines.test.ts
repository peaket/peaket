// 부정 예매 조사의 관제 경보와 표준 출력 줄(CLEANUP-ops, 2026-12-24).
// 정본: docs/features/control-tower.md §9.2 '취소 마감 알림'·C-T68, docs/observability.md §7 '조사 화면 조회 줄', ADR-0053 결정 1(로그에 식별값 원문 금지).
// 경보 저장소는 진짜 메모리 구현이고, 표준 출력만 가로챈다.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { LogPseudonymizer } from '@peaket/platform';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { cancelDeadlineAlertsOf, LoggingFraudAlerts, LoggingFraudNotifier, LoggingInvestigationAccess, OpsFraudAlerts } from '../src/modules/investigations/index.js';
import { LoggingResearchAlerts } from '../src/modules/research-exports/index.js';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-24T00:00:00.000Z');
const EVENT = '0194b240-0000-7000-8000-000000000301';
const OTHER_EVENT = '0194b240-0000-7000-8000-000000000302';
const FAN = '0194b240-0000-7000-8000-0000000000f1';
const ADMIN = '0194b240-0000-7000-8000-0000000000ad';
const pseudonymizer = new LogPseudonymizer(Buffer.alloc(32, 7));
const ref = (id: string) => pseudonymizer.ref(id);

afterEach(() => {
  vi.restoreAllMocks();
});
function captureStdout(): string[] {
  const lines: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
    lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stdout.write);
  return lines;
}

const undecided = (cancelDeadlineAtMs: number, o: { eventId?: string; status?: 'INVESTIGATING' | 'APPEAL_PENDING' | 'DECISION_PENDING' | 'ACTIONED' | 'CLEARED' } = {}) => ({ eventId: o.eventId ?? EVENT, status: o.status ?? ('INVESTIGATING' as const), cancelDeadlineAtMs });

describe('취소 마감 경보', () => {
  test('C-T68 ① 마감 12시간 안에 결정하지 않은 사건이 있는 회차는 SEV3이고, 1ms 전에는 없으며, 조사 중·소명 대기·결정 대기만 센다', () => {
    const deadline = NOW + 12 * HOUR;
    const cases = [undecided(deadline), undecided(deadline, { status: 'APPEAL_PENDING' }), undecided(deadline, { status: 'DECISION_PENDING' }), undecided(deadline, { status: 'ACTIONED' }), undecided(deadline, { status: 'CLEARED' })];
    expect(cancelDeadlineAlertsOf(cases, NOW - 1)).toEqual([]);
    expect(cancelDeadlineAlertsOf(cases, NOW)).toEqual([{ eventId: EVENT, severity: 'SEV3', caseCount: 3 }]);
  });

  test('C-T68 ② 마감 2시간 안이면 SEV2이고, 마감이 지나면 없다. 회차마다 따로 센다', () => {
    const deadline = NOW + 2 * HOUR;
    const cases = [undecided(deadline), undecided(NOW + 5 * HOUR, { eventId: OTHER_EVENT })];
    expect(cancelDeadlineAlertsOf(cases, NOW - 1).map((a) => a.severity)).toEqual(['SEV3', 'SEV3']);
    expect(cancelDeadlineAlertsOf(cases, NOW)).toEqual([
      { eventId: EVENT, severity: 'SEV2', caseCount: 1 },
      { eventId: OTHER_EVENT, severity: 'SEV3', caseCount: 1 },
    ]);
    expect(cancelDeadlineAlertsOf([undecided(deadline)], deadline)).toEqual([]);
  });

  test('C-T68 ①② 관제 경보 표에 한 건씩 열리고 다시 불러도 늘지 않으며, SEV2로 바뀌면 SEV3이 풀리고 결정이 끝나면 모두 풀린다. 계정·사건 ID는 없다', async () => {
    let now = NOW;
    const store = new MemoryOpsAlertStore();
    const alerts = new OpsFraudAlerts(store, () => now);
    const open = async () => (await store.list({ resolvedSinceMs: 0, limit: 10 })).filter((a) => a.resolvedAtMs === undefined).map((a) => [a.severity, a.eventKey, a.detail]);
    const deadline = NOW + 12 * HOUR;
    const sync = () => alerts.syncCancelDeadlines(cancelDeadlineAlertsOf([undecided(deadline)], now));
    await sync();
    await sync();
    expect(await open()).toEqual([['SEV3', EVENT, { eventId: EVENT, caseCount: 1, category: 'legal' }]]);
    now += 10 * HOUR;
    await sync();
    expect(await open()).toEqual([['SEV2', EVENT, { eventId: EVENT, caseCount: 1, category: 'legal' }]]);
    await alerts.syncCancelDeadlines([]);
    expect(await open()).toEqual([]);
    expect(await store.list({ resolvedSinceMs: 0, limit: 10 })).toHaveLength(2);
  });

  test('N-T56 ② 만료 경보는 이제 할 수 있는 일을 말하고 요청한 사람과 사건은 싣지 않는다', async () => {
    const store = new MemoryOpsAlertStore();
    await new OpsFraudAlerts(store, () => NOW).approvalExpired({ eventId: EVENT, approvalId: 'approval-1', action: 'CANCEL_TICKETS' });
    const [alert] = await store.list({ resolvedSinceMs: 0, limit: 10 });
    expect(alert).toMatchObject({ severity: 'SEV3', kind: 'fraud-approval-expired', detail: { eventId: EVENT, category: 'legal' } });
    expect(alert!.reason).toContain('이용 제한만 요청할 수 있습니다');
  });

  test('FX-T14 조사 작업의 SEV2·SEV3도 표준 출력 줄에 그치지 않고 관제 경보 표에 남는다 [ASVS v5.0.0-16.3.4]', async () => {
    const lines = captureStdout();
    const store = new MemoryOpsAlertStore();
    const alerts = new OpsFraudAlerts(store, () => NOW, new LoggingFraudAlerts());
    await alerts.raise({ eventId: EVENT, version: 3, severity: 'SEV2', kind: 'FRAUD_SNAPSHOT_MISMATCH' });
    await alerts.raise({ eventId: EVENT, version: 3, severity: 'SEV2', kind: 'FRAUD_SNAPSHOT_MISMATCH' });
    expect((await store.list({ resolvedSinceMs: 0, limit: 10 })).map((a) => [a.severity, a.kind, a.eventKey])).toEqual([['SEV2', 'FRAUD_SNAPSHOT_MISMATCH', `${EVENT}:3`]]);
    expect(lines.filter((l) => l.includes('fraud_alert'))).toHaveLength(2);
  });
});

describe('표준 출력 줄의 식별값', () => {
  test('C-T63 ③ [ASVS v5.0.0-16.2.5] 조사 조회 줄에는 invAccess·caseRef·rows와 부른 사람의 가명만 있고 계정 ID 원문이 없다', async () => {
    const lines = captureStdout();
    const access = new LoggingInvestigationAccess(ref);
    await access.record({ accountId: ADMIN, role: 'cs_lead', action: 'CLUSTER_LIST', eventId: EVENT, rows: 4, outcome: 'ALLOWED' });
    await access.record({ accountId: ADMIN, role: 'cs_lead', action: 'GRAPH', caseId: 'case-1', rows: 12, outcome: 'ALLOWED' });
    await access.record({ accountId: ADMIN, role: 'commander', action: 'CLUSTER', clusterId: 'cluster-1', outcome: 'DENIED' });
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toEqual([
      expect.objectContaining({ invAccess: 'CLUSTER_LIST', eventId: EVENT, rows: 4, accountRef: ref(ADMIN), outcome: 'ALLOWED' }),
      expect.objectContaining({ invAccess: 'GRAPH', caseRef: 'case-1', rows: 12 }),
      expect.objectContaining({ invAccess: 'CLUSTER', caseRef: 'cluster-1', outcome: 'DENIED' }),
    ]);
    expect(lines.join('')).not.toContain(ADMIN);
  });

  test('ADR0053 [ASVS v5.0.0-16.2.5] 조치 알림 줄과 연구 내보내기 거절 줄에 팬·관리 계정 ID 원문이 없다', async () => {
    const lines = captureStdout();
    const n = new LoggingFraudNotifier(ref);
    const base = { eventId: EVENT, caseId: 'case-1', accountId: FAN };
    await n.holderNotice({ ...base, ticketIds: ['t'], dueAtMs: NOW });
    await n.actionNotice({ ...base, action: 'RESTRICT', ticketIds: [], restrictionEndsAtMs: null });
    await n.holderResult({ ...base, ticketIds: ['t'], result: 'CANCELED' });
    await n.objectionDecided({ ...base, decision: 'ACCEPTED', reason: '팬이 적은 소명', restrictionLifted: true });
    await n.restrictionLifted(base);
    await n.transferLockReleased(base);
    const store = new MemoryOpsAlertStore();
    const research = new LoggingResearchAlerts({ ref, store });
    const denial = { kind: 'RESEARCH_EXPORT_DENIALS', accountId: ADMIN, atMs: NOW, severity: 'SEV3' } as const;
    await research.raise({ ...denial, count: 3 });
    await research.raise({ ...denial, count: 4 });
    expect(lines).toHaveLength(8);
    const text = lines.join('') + JSON.stringify(await store.list({ resolvedSinceMs: 0, limit: 10 }));
    expect(text).not.toContain(FAN);
    expect(text).not.toContain(ADMIN);
    expect(text).not.toContain('팬이 적은 소명');
    expect(text).toContain(ref(FAN));
    // 같은 사람의 같은 날 거절은 경보 한 건이다
    expect((await store.list({ resolvedSinceMs: 0, limit: 10 })).map((a) => [a.severity, a.kind])).toEqual([['SEV3', 'research-export-denials']]);
  });
});
