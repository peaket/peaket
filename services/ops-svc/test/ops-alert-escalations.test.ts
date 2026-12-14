// F-06-3-notice J-T47 ③④ O-07·O-08: 승인·지급 경보를 관제 경보 원장에 여는 어댑터(시험 담당, 2026-12-14). 계획 §3.1·§3.2·§4.2.
// 정본: docs/data.md ops_alert, docs/features/settlement.md §5.1·§11, ADR-0468 결정 4·5. 진짜: 메모리 ops_alert(실제 표와 같은 규칙, 짝은 test-int/ops-alert-resolution.int.test.ts O-21).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { OpsAlertEscalations } from '../src/modules/approvals/index.js';
import type { ApprovalEscalationAlerts } from '../src/modules/approvals/domain/lifecycle-ports.js';

type Alert = Parameters<ApprovalEscalationAlerts['open']>[0];
const BATCH_KIND = 'settlement_batch_unapproved' as const;
const COMMANDER = { kind: 'ROLE', role: 'commander' } as const;

const batchAlert = (batchId: string, over: Partial<Alert> = {}): Alert => ({
  kind: BATCH_KIND, dedupeKey: `payout-batch-unapproved:${batchId}`, batchId, pg: 'TOSS', payoutDate: '2026-12-01', postponedPayoutDate: '2026-12-02', recipient: COMMANDER, ...over,
});
const approvalAlert = (approvalId: string): Alert => ({ kind: 'APPROVAL_ESCALATED', approvalId, dedupeKey: `approval-escalated:${approvalId}`, recipient: COMMANDER });

const stage = () => {
  const store = new MemoryOpsAlertStore();
  return { store, alerts: new OpsAlertEscalations(store), open: () => store.alerts.filter((a) => a.resolvedAtMs === undefined).map((a) => a.eventKey).sort() };
};

describe('F-06-3 NOTICE J-T47 관제 경보 열기', () => {
  test('F-06-3 NOTICE J-T47 ③ O-07 같은 지급일·결제사의 묶음 둘은 경보 두 건이고 제목에서 묶음을 가른다', async () => {
    const s = stage();
    const [a, b, approvalId] = [randomUUID(), randomUUID(), randomUUID()];
    await s.alerts.open(batchAlert(a, { approvalId }));
    await s.alerts.open(batchAlert(b));
    expect(s.open()).toEqual([`payout-batch-unapproved:${a}`, `payout-batch-unapproved:${b}`].sort());
    for (const batchId of [a, b]) {
      const row = s.store.alerts.find((x) => x.eventKey.endsWith(batchId))!;
      expect(row).toMatchObject({ kind: BATCH_KIND, severity: 'SEV3', source: 'ops-svc', detail: { batchId, pg: 'TOSS', payoutDate: '2026-12-01', postponedPayoutDate: '2026-12-02', recipientRole: 'commander' } });
      // 관제 화면의 제목이다: 한국어 한 문장에 묶음 ID와 미룬 지급일이 있다
      expect(row.reason).toContain(batchId);
      expect(row.reason).toContain('2026-12-02');
      expect(row.reason).toMatch(/[가-힣]/);
      expect(row.reason).not.toContain('\n');
    }
    expect(s.store.alerts.find((x) => x.eventKey.endsWith(a))!.detail).toMatchObject({ approvalId });
  });

  test('F-06-3 NOTICE J-T47 ③ O-07 같은 묶음을 다시 열어도 한 건이고 첫 값이 남는다', async () => {
    const s = stage();
    const batchId = randomUUID();
    await s.alerts.open(batchAlert(batchId));
    const first = structuredClone(s.store.alerts);
    await s.alerts.open(batchAlert(batchId, { postponedPayoutDate: '2026-12-09' }));
    expect(s.store.alerts).toEqual(first);
    expect(first).toHaveLength(1);
  });

  test('F-06-3 NOTICE J-T47 ③ O-07 상위 승인 경보는 승인마다 한 건이고 제목에 승인 ID가 있다', async () => {
    const s = stage();
    const [a, b] = [randomUUID(), randomUUID()];
    for (const id of [a, b]) await s.alerts.open(approvalAlert(id));
    expect(s.open()).toEqual([`approval-escalated:${a}`, `approval-escalated:${b}`].sort());
    for (const id of [a, b]) {
      const row = s.store.alerts.find((x) => x.eventKey === `approval-escalated:${id}`)!;
      expect(row).toMatchObject({ kind: 'APPROVAL_ESCALATED', severity: 'SEV3', source: 'ops-svc', detail: { approvalId: id, recipientRole: 'commander' } });
      expect(row.reason).toContain(id);
    }
  });

  test('F-06-3 NOTICE J-T47 ③ O-07 경보를 적지 못하면 던진다(만료 원장이 실패로 남긴다)', async () => {
    class Broken extends MemoryOpsAlertStore {
      override async open(): Promise<never> {
        throw new Error('ops_alert에 쓰지 못했다(시험 주입)');
      }
    }
    await expect(new OpsAlertEscalations(new Broken()).open(batchAlert(randomUUID()))).rejects.toThrow('시험 주입');
  });
});

describe('F-06-3 NOTICE J-T47 관제 경보 맞추기', () => {
  /** 열린 묶음 경보 둘, 같은 열쇠 앞부분을 쓰지 않는 다른 종류 둘 */
  const seeded = async () => {
    const s = stage();
    const [keep, gone] = [randomUUID(), randomUUID()];
    for (const id of [keep, gone]) await s.alerts.open(batchAlert(id));
    const other = approvalAlert(randomUUID());
    await s.alerts.open(other);
    await s.store.open({ alertId: randomUUID(), eventKey: 'cs-case:1', kind: 'CS_CASE_OVERDUE', severity: 'SEV3', source: 'ops-svc', reason: '처리 기한이 지났다', detail: {}, nowMs: 1 });
    return { ...s, keep, gone, otherKeys: [other.dedupeKey, 'cs-case:1'] };
  };

  test('F-06-3 NOTICE J-T47 ④ O-08 목록에 있는데 안 열린 것을 열고, 목록에 없는 열린 것만 풀고, 다른 종류는 그대로 둔다', async () => {
    const s = await seeded();
    const fresh = randomUUID();
    await s.alerts.sync!(BATCH_KIND, [batchAlert(s.keep), batchAlert(fresh)]);
    expect(s.open()).toEqual([`payout-batch-unapproved:${s.keep}`, `payout-batch-unapproved:${fresh}`, ...s.otherKeys].sort());
    const closed = s.store.alerts.find((a) => a.eventKey.endsWith(s.gone))!;
    expect(closed.resolvedAtMs).toBeTypeOf('number');
    expect(closed.resolvedReason).toMatch(/\S/);
    // sync가 연 것도 open이 연 것과 같은 제목·자세한 값이다
    expect(s.store.alerts.find((a) => a.eventKey.endsWith(fresh))).toMatchObject({ severity: 'SEV3', reason: expect.stringContaining(fresh), detail: { batchId: fresh, postponedPayoutDate: '2026-12-02' } });
  });

  test('F-06-3 NOTICE J-T47 ④ O-08 빈 목록이면 그 종류만 모두 풀고, 다시 목록에 들면 같은 행을 다시 연다', async () => {
    const s = await seeded();
    await s.alerts.sync!(BATCH_KIND, []);
    expect(s.open()).toEqual([...s.otherKeys].sort());
    const rows = s.store.alerts.length;
    await s.alerts.sync!(BATCH_KIND, [batchAlert(s.gone)]);
    expect(s.open()).toEqual([`payout-batch-unapproved:${s.gone}`, ...s.otherKeys].sort());
    expect(s.store.alerts).toHaveLength(rows);
  });

  test('F-06-3 NOTICE J-T47 ④ O-08 열린 목록을 읽지 못하면 아무것도 풀지 않는다', async () => {
    const s = await seeded();
    const before = s.open();
    s.store.openKeys = async () => {
      throw new Error('열린 경보를 읽지 못했다(시험 주입)');
    };
    await expect(s.alerts.sync!(BATCH_KIND, [])).rejects.toThrow('시험 주입');
    expect(s.open()).toEqual(before);
  });

  test('F-06-3 NOTICE J-T47 ④ O-08 openKeys는 그 종류의 열린 열쇠만 준다', async () => {
    const s = await seeded();
    await s.store.resolve({ eventKey: `payout-batch-unapproved:${s.gone}`, kind: BATCH_KIND, reason: '풀림', nowMs: 2 });
    expect([...(await s.store.openKeys(BATCH_KIND))]).toEqual([`payout-batch-unapproved:${s.keep}`]);
    expect([...(await s.store.openKeys('NONE'))]).toEqual([]);
  });
});
