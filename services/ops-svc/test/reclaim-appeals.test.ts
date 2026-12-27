// 양도 회수의 예고·소명·결과(ADR-0623, POL-038 ③, transfer-refund §7.1). 저장소는 메모리, core-svc는 대역이다.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import { ApprovalLifecycle, type ReclaimNoticeSender } from '../src/modules/approvals/index.js';
import { MemoryApprovalLifecycleStore } from '../src/modules/approvals/adapters/memory-lifecycle-store.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { csCaseKit, MemoryCsCaseStore } from '../src/modules/cases/index.js';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-28T01:00:00.000Z');
const ENTRY = T0 + 5 * DAY;
const lead = { accountId: randomUUID(), sessionId: 's1', role: 'cs_lead' };
const commander = { accountId: randomUUID(), sessionId: 's2', role: 'commander' };
const HOLDER = randomUUID();
type Sent = Parameters<ReclaimNoticeSender['set']>[0];

let now = T0;
let sent: Sent[];
let down: boolean;
let reclaim: () => Promise<{ result: string }>;
let store: MemoryApprovalLifecycleStore;
let cases: MemoryCsCaseStore;
let audit: MemoryAuditChain;
let approvals: ApprovalLifecycle;

const start = (o: { entryStartsAtMs?: number } = {}) => {
  audit = new MemoryAuditChain();
  store = new MemoryApprovalLifecycleStore(audit);
  cases = new MemoryCsCaseStore();
  const kit = csCaseKit({ store: cases, alerts: new MemoryOpsAlertStore() });
  approvals = new ApprovalLifecycle({
    store,
    audit,
    clock: { now: () => now, monotonicMs: () => now },
    reauth: { verify: async (token: string | undefined) => ({ accountId: token! }) } as never,
    targets: {
      basis: async () => ({ targetAccountId: randomUUID(), expectedHolderAccountId: HOLDER, entryStartsAtMs: o.entryStartsAtMs ?? ENTRY, eventId: randomUUID(), seatLabel: 'R구역 12열 7번' }),
      changed: async () => 'OK',
    },
    executors: { refund: async () => { throw new Error('부르지 않는다'); }, reclaim: () => reclaim() as never },
    reclaimNotices: {
      async set(i) {
        if (down) throw new Error('core 연결 실패');
        sent.push(i);
      },
      async appeal() {
        if (down) throw new Error('core 연결 실패');
        return { body: '친구에게 받았습니다' };
      },
    },
    reclaimCases: kit.reclaimAppeals,
  });
};

beforeEach(() => {
  now = T0;
  sent = [];
  down = false;
  reclaim = async () => ({ result: 'RECLAIMED' });
  start();
});

const request = () => approvals.request({ kind: 'TRANSFER_RECLAIM', targetRef: randomUUID(), amount: 0, reasonCode: 'ACCOUNT_TAKEOVER', reasonText: '계정 탈취 신고' }, lead);
const approve = async (id: string) => approvals.approve(id, commander, commander.accountId, undefined, String((await store.find(id))!.version));
const appeal = (id: string, o: Partial<{ appealId: string; accountId: string; atMs: number }> = {}) =>
  approvals.receiveReclaimAppeal(id, { appealId: o.appealId ?? randomUUID(), accountId: o.accountId ?? HOLDER, submittedAt: new Date(o.atMs ?? now).toISOString() });

describe('양도 회수 예고', () => {
  test('요청하면 받은 사람에게 소명 기한과 함께 알리고, 기한이 지나야 승인된다', async () => {
    const r = await request();
    expect(sent).toEqual([expect.objectContaining({ approvalId: r.approvalId, accountId: HOLDER, seatLabel: 'R구역 12열 7번', dueAtMs: T0 + DAY, outcome: null })]);
    expect(r.reclaimAppeal).toMatchObject({ noticeSent: true, dueAt: new Date(T0 + DAY).toISOString(), submittedAt: null });

    now = T0 + DAY - 1;
    await expect(approve(r.approvalId)).rejects.toMatchObject({ status: 409, slug: 'reclaim-appeal-window' });
    now = T0 + DAY;
    expect((await approve(r.approvalId)).status).toBe('DONE');
    expect(sent.at(-1)).toMatchObject({ outcome: 'RECLAIMED' });
  });

  test('예고가 닿지 않으면 하루가 지나도 승인되지 않고, 5분 작업이 보낸 때부터 하루를 센다', async () => {
    down = true;
    const r = await request();
    expect(r.reclaimAppeal).toMatchObject({ noticeSent: false });
    now = T0 + DAY + 1;
    await expect(approve(r.approvalId)).rejects.toMatchObject({ status: 409, slug: 'reclaim-appeal-window' });
    expect(await approvals.tick()).toMatchObject({ failed: 1 });

    down = false;
    now = T0 + 2 * DAY;
    expect(await approvals.tick()).toMatchObject({ failed: 0 });
    expect(sent).toEqual([expect.objectContaining({ dueAtMs: T0 + 3 * DAY })]);
    now = T0 + 3 * DAY - 1;
    await expect(approve(r.approvalId)).rejects.toMatchObject({ slug: 'reclaim-appeal-window' });
    now = T0 + 3 * DAY;
    expect((await approve(r.approvalId)).status).toBe('DONE');
  });

  test('입장이 하루 안에 시작되면 알리는 기한은 입장 시작이다', async () => {
    start({ entryStartsAtMs: T0 + 3_600_000 });
    await request();
    expect(sent[0]).toMatchObject({ dueAtMs: T0 + 3_600_000 });
  });

  test('보내기 시작한 예고의 결과만 알린다. 닿았는지 모르면 알리고, 시작한 적이 없으면 알리지 않는다', async () => {
    down = true;
    const r = await request();
    down = false;
    await approvals.withdraw(r.approvalId, lead, '신고 취소', '1');
    expect(sent).toEqual([expect.objectContaining({ outcome: 'NOT_RECLAIMED' })]);
    expect((await store.find(r.approvalId))!.reclaim!.state).toBe('CLOSED');

    sent = [];
    const other = await request();
    store.rows.set(other.approvalId, { ...(await store.find(other.approvalId))!, reclaim: { ...(await store.find(other.approvalId))!.reclaim!, state: 'NONE' } });
    sent = [];
    await approvals.withdraw(other.approvalId, lead, '신고 취소', '1');
    expect(sent).toEqual([]);
  });
});

describe('받은 사람의 소명', () => {
  test('기한 안의 소명을 잇고 승인 기한을 이어받은 CS 건을 연다. 같은 소명을 다시 받아도 하나다', async () => {
    const r = await request();
    const appealId = randomUUID();
    expect(await appeal(r.approvalId, { appealId })).toEqual({ result: 'SUBMITTED' });
    expect(await appeal(r.approvalId, { appealId, atMs: now + 1_000 })).toEqual({ result: 'SUBMITTED' });
    const open = await cases.findOpen('APPEAL', appealId);
    expect(open).toMatchObject({ category: 'RECLAIM', resultDueAtMs: Date.parse(r.dueAt) });
    expect(cases.appealAccounts.get(appealId)).toBe(HOLDER);
    expect((await store.find(r.approvalId))!.reclaim!.appealSubmittedAt).toEqual(new Date(T0));
    await expect(appeal(r.approvalId)).rejects.toMatchObject({ status: 409, slug: 'appeal-state-invalid' });
  });

  test('남의 표와 없는 업무는 같은 404, 기한이 지나면 EXPIRED, 끝난 업무면 INVALID다', async () => {
    const r = await request();
    await expect(appeal(r.approvalId, { accountId: randomUUID() })).rejects.toMatchObject({ status: 404 });
    await expect(appeal(randomUUID())).rejects.toMatchObject({ status: 404 });
    expect(await appeal(r.approvalId, { atMs: T0 + DAY })).toEqual({ result: 'EXPIRED' });
    await approvals.withdraw(r.approvalId, lead, '신고 취소', '1');
    expect(await appeal(r.approvalId)).toEqual({ result: 'INVALID' });
    expect((await store.find(r.approvalId))!.reclaim!.appealId).toBeNull();
  });

  test('소명 글은 상세에서 cs_lead와 commander에게만 보이고 읽은 사람이 감사 기록에 남는다', async () => {
    const r = await request();
    await appeal(r.approvalId);
    expect((await approvals.get(r.approvalId, commander)).reclaimAppeal).toMatchObject({ body: '친구에게 받았습니다', bodyUnavailable: false });
    expect(audit.entries.at(-1)).toMatchObject({ recordType: 'RECLAIM_APPEAL_VIEWED', recordId: r.approvalId });
    expect(JSON.stringify(audit.entries)).not.toContain('친구에게');

    const count = audit.entries.length;
    expect((await approvals.get(r.approvalId, { ...lead, role: 'cs_agent' })).reclaimAppeal).toMatchObject({ body: null, bodyUnavailable: false });
    expect((await approvals.list({ limit: 10 }, commander)).items[0]!.reclaimAppeal).toMatchObject({ body: null });
    expect(audit.entries).toHaveLength(count);

    down = true;
    expect((await approvals.get(r.approvalId, commander)).reclaimAppeal).toMatchObject({ body: null, bodyUnavailable: true });
  });
});

describe('결과', () => {
  test('반려하면 회수하지 않음을 알리고 소명 건을 닫는다', async () => {
    const r = await request();
    const appealId = randomUUID();
    await appeal(r.approvalId, { appealId });
    await approvals.reject(r.approvalId, commander, '소명이 합리적임', '1');
    expect(sent.at(-1)).toMatchObject({ outcome: 'NOT_RECLAIMED' });
    expect(await cases.findOpen('APPEAL', appealId)).toBeUndefined();
  });

  test('연결 실패는 결과가 아니라서 알리지 않고, 다시 실행해 끝나면 회수됨을 알린다', async () => {
    const r = await request();
    now = T0 + DAY;
    reclaim = async () => { throw new Error('ticket-svc 연결 실패'); };
    await expect(approve(r.approvalId)).rejects.toMatchObject({ status: 502 });
    expect(sent.filter((s) => s.outcome)).toEqual([]);
    reclaim = async () => ({ result: 'RECLAIMED' });
    await approve(r.approvalId);
    expect(sent.filter((s) => s.outcome).map((s) => s.outcome)).toEqual(['RECLAIMED']);
  });

  test('ticket-svc가 회수를 건너뛰면 회수하지 않음이다', async () => {
    const r = await request();
    now = T0 + DAY;
    reclaim = async () => ({ result: 'SKIPPED_HOLDER_CHANGED' });
    expect((await approve(r.approvalId)).status).toBe('FAILED');
    expect(sent.at(-1)).toMatchObject({ outcome: 'NOT_RECLAIMED' });
  });

  test('결과를 못 보내도 승인은 끝나고 5분 작업이 다시 보낸다. 끝난 예고는 더 보내지 않는다', async () => {
    const r = await request();
    now = T0 + DAY;
    down = true;
    expect((await approve(r.approvalId)).status).toBe('DONE');
    down = false;
    sent = [];
    await approvals.tick();
    await approvals.tick();
    expect(sent.map((s) => s.outcome)).toEqual(['RECLAIMED']);
  });
});
