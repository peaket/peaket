// 소명 요청의 전달 확인과 조치 막기(ADR-0558, 소유자 결정 D24-20, POL-046 ③, docs/features/forensic-replay.md §6.7.5 '전달 확인').
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  appealCopiesOf,
  appealNoticeOf,
  FraudActions,
  FraudAppealCopySync,
  MemoryFraudApprovalStore,
  MemoryInvestigationStore,
  type AppealNoticeReceipt,
  type FraudAppealCopy,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
} from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-10T03:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const CASE = '0194b220-0000-7000-8000-000000000601';
const EVENT = '0194b220-0000-7000-8000-000000000602';
const A1 = '0194b220-0000-7000-8000-000000000611';
const H1 = '0194b220-0000-7000-8000-000000000621';
const T1 = '0194b220-0000-7000-8000-000000000631';
const T2 = '0194b220-0000-7000-8000-000000000632';
const ADMIN = '0194b220-0000-7000-8000-000000000641';
const CHIEF = '0194b220-0000-7000-8000-000000000642';
const ev = (seq: number, kind: string, detail: Record<string, unknown> | null, at = NOW - 3 * DAY) => ({ seq, kind, actorId: null, note: null, detail, occurredAtMs: at });

const memberOf = (o: Partial<FraudClusterMemberRecord> = {}): FraudClusterMemberRecord =>
  ({ accountId: A1, ticketCount: 2, signals: ['LINK_GRAPH'], addedBy: 'SYSTEM', removedAtMs: null, appealResult: 'PENDING', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + 11 * DAY, objectionResult: 'NONE', ...o }) as FraudClusterMemberRecord;
const caseOf = (o: Partial<FraudCaseRecord> = {}): FraudCaseRecord =>
  ({
    caseId: CASE, eventId: EVENT, clusterId: randomUUID(), status: 'APPEAL_PENDING', reasonCategory: 'MACRO_BOT', assigneeId: ADMIN, cancelDeadlineAtMs: NOW + 5 * DAY, appealDueAtMs: NOW - HOUR,
    approvalId: null, investigatorOpinion: null, outcomeLabel: null, version: 2, createdAtMs: NOW - 4 * DAY, closedAtMs: null, members: [memberOf()],
    events: [
      ev(1, 'CREATED', null, NOW - 4 * DAY),
      ev(2, 'APPEAL_REQUESTED', { accountIds: [A1], dueAt: iso(NOW - HOUR), notifiedHolders: [{ accountId: H1, ticketIds: [T2] }] }),
      ev(3, 'LOCK_APPLIED', { accountIds: [A1], expiresAt: iso(NOW + 11 * DAY) }),
    ],
    ...o,
  }) as FraudCaseRecord;
const ROWS = [
  { ticketId: T1, payerAccountId: A1, holderAccountId: A1, status: 'ISSUED', entryRecorded: false },
  { ticketId: T2, payerAccountId: A1, holderAccountId: H1, status: 'ISSUED', entryRecorded: false },
];

async function harness(c: FraudCaseRecord, receipts: Record<string, AppealNoticeReceipt> = {}) {
  let now = NOW;
  const store = new MemoryInvestigationStore();
  await store.putCase(c);
  const approvals = new MemoryFraudApprovalStore(store);
  const sent: FraudAppealCopy[] = [];
  const cancelled: unknown[] = [];
  const restrictions: { accountId: string; untilMs: number }[] = [];
  const tickets = { listForAction: async () => ROWS };
  const sync = new FraudAppealCopySync({
    store,
    tickets,
    restrictions: { activeForCase: async () => restrictions },
    sender: { set: async (i) => (sent.push(i), receipts[i.accountId] ?? { delivery: 'PENDING', deliveredAtMs: null }) },
    now: () => now,
  });
  const quiet = async () => undefined;
  const actions = new FraudActions({
    store, approvals, tickets,
    schedule: { get: async () => undefined },
    cancellations: { cancel: async (i: { targets: { ticketId: string }[] }) => (cancelled.push(i), i.targets.map((t) => ({ ticketId: t.ticketId, outcome: 'ACCEPTED' }))) },
    restrictions: { identity: { restrict: quiet, lift: quiet }, queue: { set: quiet }, purchase: { set: quiet }, activeForCase: async () => [] },
    copies: sync,
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: quiet },
    labels: { apply: quiet },
    notifier: { holderNotice: quiet, actionNotice: quiet, holderResult: quiet, objectionDecided: quiet, restrictionLifted: quiet, transferLockReleased: quiet, deadlineNotice: quiet },
    calendar: new WeekendHolidayCalendar(),
    approverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
    reauth: { verify: async () => ({ accountId: CHIEF }) },
    now: () => now,
  } as unknown as ConstructorParameters<typeof FraudActions>[0]);
  const request = (fraudAction: 'CANCEL_TICKETS' | 'RESTRICT', ticketIds?: string[]) =>
    actions.request({ accountId: ADMIN, role: 'cs_lead' }, CASE, { accountRef: ADMIN, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, { fraudAction, accountIds: [A1], ...(ticketIds ? { ticketIds } : {}), reason: '근거' });
  return { store, approvals, actions, sync, sent, cancelled, restrictions, request, at: (ms: number) => void (now = ms), read: async () => (await store.getCase(CASE))! };
}
const undelivered = { status: 409, slug: 'appeal-notice-not-delivered' };
const delivered = (deliveredAtMs: number): AppealNoticeReceipt => ({ delivery: 'DELIVERED', deliveredAtMs });

describe('ADR-0558 전달되지 않은 소명 요청은 조치를 막는다', () => {
  test('POL-046 ③ 전달 기록이 없으면 기한이 지나도 표 취소와 이용 제한을 요청할 수 없고 사건도 바뀌지 않는다', async () => {
    const h = await harness(caseOf());
    await expect(h.request('CANCEL_TICKETS')).rejects.toMatchObject(undelivered);
    await expect(h.request('RESTRICT')).rejects.toMatchObject(undelivered);
    expect(await h.read()).toEqual(caseOf({ clusterId: (await h.read()).clusterId }));
    expect(h.cancelled).toEqual([]);
  });

  test('POL-046 ③ 이 규칙 전에 만든 승인 대기 요청도 실행 직전에 막고 승인은 대기로 남는다', async () => {
    const h = await harness(caseOf());
    const c = await h.read();
    // 전달 기록이 있는 채로 요청한 뒤 기록이 없는 사건으로 바꿔 놓는다(옛 요청의 모습)
    await h.store.updateCase({ ...c, version: 3, events: [...c.events, ev(4, 'APPEAL_NOTICE_DELIVERED', { accountId: A1, deliveredAt: iso(NOW - 2 * DAY) })] }, 2, [ev(4, 'APPEAL_NOTICE_DELIVERED', { accountId: A1, deliveredAt: iso(NOW - 2 * DAY) })], {});
    const { approvalId } = (await h.request('RESTRICT')) as { approvalId: string };
    const asked = await h.read();
    h.store.getCase = async () => ({ ...asked, events: asked.events.filter((e) => e.kind !== 'APPEAL_NOTICE_DELIVERED') });
    await h.actions.getApproval(approvalId, { accountId: CHIEF, role: 'commander' });
    await expect(h.actions.approve(approvalId, { accountId: CHIEF, role: 'commander' }, 'token', { reason: '근거' })).rejects.toMatchObject(undelivered);
    expect((await h.approvals.get(approvalId))!.status).toBe('PENDING_APPROVAL');
    expect((await h.actions.getApproval(approvalId, { accountId: CHIEF, role: 'commander' })) as object).toMatchObject({ fraudCaseSummary: { appealNoticeMissingCount: 1 } });
  });

  test('POL-046 ③ 받은 사람의 안내가 전달되지 않았으면 그 표를 취소하지 못하고, 요청 때 없던 받은 사람의 표는 건너뛴다', async () => {
    const h = await harness(caseOf({ members: [memberOf({ appealResult: 'REJECTED' })] }));
    await expect(h.request('CANCEL_TICKETS', [T1, T2])).rejects.toMatchObject(undelivered);
    const late = await harness(caseOf({ members: [memberOf({ appealResult: 'REJECTED' })], events: [ev(1, 'CREATED', null), ev(2, 'APPEAL_REQUESTED', { accountIds: [A1], dueAt: iso(NOW - HOUR), notifiedHolders: [] })] }));
    const { approvalId } = (await late.request('CANCEL_TICKETS', [T1, T2])) as { approvalId: string };
    await late.actions.getApproval(approvalId, { accountId: CHIEF, role: 'commander' });
    await late.actions.approve(approvalId, { accountId: CHIEF, role: 'commander' }, 'token', { reason: '근거' });
    expect(late.cancelled).toMatchObject([{ targets: [{ ticketId: T1 }] }]);
    await expect((await harness(caseOf({ members: [memberOf({ appealResult: 'REJECTED' })], events: [ev(1, 'CREATED', null)] }))).request('CANCEL_TICKETS', [T2])).rejects.toMatchObject(undelivered);
  });
});

describe('ADR-0558 전달 상태와 기한', () => {
  test('POL-046 ③ 전달되면 그때부터 24시간이 되게 기한을 늘리고, 그 기한이 지난 뒤에야 조치할 수 있다', async () => {
    const h = await harness(caseOf(), { [A1]: delivered(NOW - 2 * HOUR) });
    await h.sync.run();
    const c = await h.read();
    expect(appealNoticeOf(c, A1)).toEqual({ status: 'DELIVERED', deliveredAt: iso(NOW - 2 * HOUR) });
    expect([c.members[0]!.appealDueAtMs, c.appealDueAtMs]).toEqual([NOW + 22 * HOUR, NOW + 22 * HOUR]);
    await expect(h.request('RESTRICT')).rejects.toMatchObject({ status: 409, slug: 'appeal-due-not-passed' });
    // 늘어난 기한을 팬 화면에도 보낸다
    expect(h.sent.at(-2)).toMatchObject({ accountId: A1, version: c.version, dueAtMs: NOW + 22 * HOUR });
    h.at(NOW + 23 * HOUR);
    await expect(h.request('RESTRICT')).resolves.toMatchObject({ status: 'PENDING_APPROVAL' });
  });

  test('기한까지 충분히 남기고 전달됐으면 기한은 그대로이고, 다시 돌아도 기록은 하나다', async () => {
    const due = NOW + 2 * DAY;
    const h = await harness(caseOf({ appealDueAtMs: due, members: [memberOf({ appealDueAtMs: due })] }), { [A1]: delivered(NOW - DAY), [H1]: delivered(NOW - DAY) });
    await h.sync.run();
    await h.sync.run();
    const c = await h.read();
    expect(c.appealDueAtMs).toBe(due);
    expect(c.events.filter((e) => e.kind === 'APPEAL_NOTICE_DELIVERED').map((e) => e.detail!.accountId)).toEqual([A1, H1]);
  });

  test.each([['보내는 중', 'PENDING'], ['반송', 'FAILED'], ['상태를 주지 않는 옛 core-svc', 'UNKNOWN']] as const)('POL-046 ③ %s이면 기한을 흘리지 않고 24시간씩 미루며 조치는 막힌 채로 둔다', async (_name, delivery) => {
    const h = await harness(caseOf(), { [A1]: { delivery, deliveredAtMs: null }, [H1]: { delivery, deliveredAtMs: null } });
    await h.sync.run();
    const c = await h.read();
    expect(c.members[0]!.appealDueAtMs).toBe(NOW + DAY);
    expect(appealNoticeOf(c, A1).status).toBe(delivery === 'FAILED' ? 'FAILED' : 'PENDING');
    h.at(NOW + 2 * DAY);
    await expect(h.request('RESTRICT')).rejects.toMatchObject(undelivered);
    await h.sync.run();
    expect((await h.read()).members[0]!.appealDueAtMs).toBe(NOW + 3 * DAY);
    // 양도 잠금의 최대 기한이 지나면 더 미루지 않는다. 그래도 조치는 막혀 있다
    h.at(NOW + 12 * DAY);
    await h.sync.run();
    expect((await h.read()).members[0]!.appealDueAtMs).toBe(NOW + 3 * DAY);
    await expect(h.request('RESTRICT')).rejects.toMatchObject(undelivered);
  });

  test('전달되기 전에는 기한이 지난 뒤 낸 소명도 받는다. 전달된 뒤 기한이 지나면 받지 않는다', async () => {
    const send = (h: Awaited<ReturnType<typeof harness>>) => h.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: A1, party: 'PAYER', submittedAt: iso(NOW) });
    expect(await send(await harness(caseOf()))).toMatchObject({ result: 'SUBMITTED' });
    const c = caseOf();
    expect(await send(await harness({ ...c, events: [...c.events, ev(4, 'APPEAL_NOTICE_DELIVERED', { accountId: A1, deliveredAt: iso(NOW - 2 * DAY) })] }))).toMatchObject({ result: 'EXPIRED' });
  });

  test('ADR-0173 결정 4 받은 사람은 조치 전에 기한 안이면 사정을 알릴 수 있고, 안내받지 않은 남은 409다', async () => {
    const h = await harness(caseOf({ appealDueAtMs: NOW + DAY, members: [memberOf({ appealDueAtMs: NOW + DAY })] }));
    const send = (accountId: string) => h.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId, party: 'HOLDER', submittedAt: iso(NOW) });
    expect(await send(H1)).toMatchObject({ result: 'HOLDER_STATEMENT' });
    expect((await h.read()).status).toBe('APPEAL_PENDING');
    await expect(send(randomUUID())).rejects.toMatchObject({ status: 409 });
  });
});

describe('ADR-0558 사본은 저장된 사건 하나에서 만든다', () => {
  const copies = (c: FraudCaseRecord, o: { restrictions?: { accountId: string; untilMs: number }[]; tickets?: typeof ROWS; entryOpensAtMs?: number } = {}) =>
    new Map(appealCopiesOf({ case: c, tickets: o.tickets ?? ROWS, restrictions: o.restrictions ?? [], entryOpensAtMs: o.entryOpensAtMs ?? null, nowMs: NOW }).map((x) => [x.accountId, x]));

  test('소명을 낸 뒤와 불인정된 뒤에도 양도 잠금은 걸린 채이고, 인정·잠금 풀림·입장 시작이면 풀린다', () => {
    const lock = (c: FraudCaseRecord, o = {}) => copies(c, o).get(A1)!.lockActive;
    for (const appealResult of ['PENDING', 'SUBMITTED', 'REJECTED'] as const) expect(lock(caseOf({ members: [memberOf({ appealResult })] })), appealResult).toBe(true);
    expect(lock(caseOf({ members: [memberOf({ appealResult: 'ACCEPTED' })] }))).toBe(false);
    const c = caseOf();
    expect(lock({ ...c, events: [...c.events, ev(4, 'LOCK_RELEASED', { accountId: A1, releaseReason: 'MAX_DEADLINE' })] })).toBe(false);
    expect(lock({ ...c, events: [...c.events, ev(4, 'ACTION_REQUESTED', { approvalId: 'p', accountIds: [A1] }), ev(5, 'ACTION_REJECTED', { approvalId: 'p' })] })).toBe(false);
    expect(lock(c, { entryOpensAtMs: NOW })).toBe(false);
  });

  test('ASVS 8.2.2 받은 사람의 사본에는 사유·결제자·잠금·이의가 없고, 다른 계정과 근거 신호는 어느 사본에도 없다', () => {
    const c = caseOf({ status: 'ACTIONED', members: [memberOf({ appealResult: 'REJECTED', actionNotifiedAtMs: NOW - DAY })] });
    c.events.push(ev(4, 'ACTION_EXECUTED', { action: 'CANCEL_TICKETS', targets: ROWS, results: [{ ticketId: T1, outcome: 'ACCEPTED' }, { ticketId: T2, outcome: 'ACCEPTED' }] }));
    const both = copies(c, { restrictions: [{ accountId: A1, untilMs: NOW + 300 * DAY }] });
    expect(both.get(A1)).toMatchObject({ party: 'PAYER', cancelledTicketIds: [T1, T2], restrictedUntilMs: NOW + 300 * DAY, objectionDueAtMs: NOW + 29 * DAY });
    expect(both.get(H1)).toMatchObject({ party: 'HOLDER', cancelledTicketIds: [T2], excludedTicketIds: [], reasonCategories: [], lockedTicketIds: [], lockActive: false, objectionDueAtMs: null });
    expect(JSON.stringify(both.get(H1))).not.toMatch(new RegExp(`${A1}|MACRO_BOT|LINK_GRAPH`));
    expect(JSON.stringify(both.get(A1))).not.toMatch(new RegExp(`${H1}|LINK_GRAPH`));
  });

  test('돌려준 표는 받은 사람의 사본에서 빠지고, 취소 마감이 지나면 남은 표는 취소 대상에서 빠졌다고 한 번 알린다', async () => {
    expect(copies(caseOf(), { tickets: [ROWS[0]!, { ...ROWS[1]!, holderAccountId: A1 }] }).get(H1)!.heldTicketIds).toEqual([]);
    const h = await harness(caseOf({ cancelDeadlineAtMs: NOW - 1 }), { [A1]: delivered(NOW - 2 * DAY), [H1]: delivered(NOW - 2 * DAY) });
    await h.sync.run();
    await h.sync.run();
    await h.sync.run();
    expect((await h.read()).events.filter((e) => e.kind === 'HOLDER_TICKETS_EXCLUDED')).toHaveLength(1);
    expect(h.sent.filter((x) => x.accountId === H1).at(-1)).toMatchObject({ excludedTicketIds: [T2] });
  });

  test('저장되기 전의 판은 보내지 않는다. 표나 제한을 읽지 못하면 틀린 사본을 보내지 않는다', async () => {
    const h = await harness(caseOf());
    await h.sync.set({ caseId: CASE, version: 3 } as FraudAppealCopy);
    await h.sync.flush();
    expect(h.sent).toEqual([]);
    const c = await h.read();
    await h.store.updateCase({ ...c, version: 3 }, 2, [], {});
    await h.sync.flush();
    expect(h.sent.map((x) => x.version)).toEqual([3, 3]);
    const broken = new FraudAppealCopySync({ store: h.store, tickets: { listForAction: async () => Promise.reject(new Error('down')) }, sender: { set: async (i) => (h.sent.push(i), delivered(NOW)) }, now: () => NOW });
    const before = h.sent.length;
    expect(await broken.sync(await h.read())).toBe(false);
    expect(h.sent.length).toBe(before);
  });
});
