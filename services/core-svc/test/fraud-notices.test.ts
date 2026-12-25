// 부정 예매 소명·조치 알림과 전달 상태(N-T16, notify §4.5, POL-046 ⑦, ADR-0171·0173·0558, 소유자 결정 D24-20).
import * as grpc from '@grpc/grpc-js';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { fraudSmsBodyOf, isSmsJobAllowed, messageOf } from '../src/modules/notify/domain/fan-notify.js';
import { fraudEmailBodyOf, planFraudNotices, type FraudAppealSnapshot, type FraudNoticeState } from '../src/modules/notify/domain/fraud-notices.js';
import { FakeMailTransport, FakePushTransport, FanNotificationWorker, FraudAppealNotices, MemoryFanNotifyStore, MemoryNotificationInboxStore, MemoryRecipientDirectory } from '../src/modules/notify/index.js';
import { fraudSmsFromEnv } from '../src/modules/notify/adapters/config.js';
import { MemoryFraudNoticeStore } from '../src/modules/notify/adapters/memory-fraud-notice-store.js';
import { MemoryNotificationIntakeWriter } from '../src/modules/notify/adapters/memory-notification-intake-writer.js';
import { MemoryFraudAppealViews, SupportAppeals, supportViewServices } from '../src/modules/support/index.js';
import { OPTOUT_KEY, seedEvent } from './fan-notify-support.js';
import { fan, FakeIdentity, logSinkUnit, NOW_MS } from './support.js';

const DAY = 86_400_000;
const EVENT_INFO = { productionName: '겨울 콘서트', eventStartsAt: new Date(NOW_MS + 9 * DAY).toISOString(), entryOpensAtMs: NOW_MS + 9 * DAY - 2 * 3_600_000 };
const payer = (o: Partial<FraudAppealSnapshot> = {}): FraudAppealSnapshot => ({
  accountId: randomUUID(), caseId: randomUUID(), eventId: randomUUID(), party: 'PAYER', version: 2, state: 'OPEN', reasonCategories: ['MACRO_BOT', 'LIMIT_EVASION'],
  dueAtMs: NOW_MS + 3 * DAY, lockedTicketIds: ['t1', 't2'], heldTicketIds: [], excludedTicketIds: [], lockActive: true, lockExpiresAtMs: NOW_MS + 14 * DAY,
  objectionDueAtMs: null, objectionState: 'NONE', actionResult: null, priorityPurchases: [], caseStatus: 'APPEAL_PENDING', ...o,
});
const holder = (o: Partial<FraudAppealSnapshot> = {}) => payer({ party: 'HOLDER', reasonCategories: [], lockedTicketIds: [], lockActive: false, lockExpiresAtMs: null, heldTicketIds: ['t1', 't2'], ...o });

/** 판을 차례로 넣어 판마다 나온 알림 종류를 본다 */
function play(first: FraudAppealSnapshot, ...changes: (Partial<FraudAppealSnapshot> & { atMs?: number })[]) {
  let prev: FraudNoticeState | undefined;
  let view = first;
  const steps = [{}, ...changes].map((c: Partial<FraudAppealSnapshot> & { atMs?: number }, i) => {
    const { atMs, ...over } = c;
    view = { ...view, ...over, version: first.version + i };
    const r = planFraudNotices({ prev, view, event: EVENT_INFO, nowMs: atMs ?? NOW_MS })!;
    prev = r.next;
    return r.notices;
  });
  return { kinds: steps.map((s) => s.map((n) => n.kind)), steps, last: () => prev!, view: () => view };
}

describe('N-T16 무엇을 언제 알리는가', () => {
  test('N-T16 ① 첫 판은 소명 요청 한 번이고, 같은 판과 알릴 것이 없는 큰 판은 늘리지 않는다', () => {
    const p = play(payer(), {}, { dueAtMs: NOW_MS + 4 * DAY }, { state: 'SUBMITTED' });
    expect(p.kinds).toEqual([['FRAUD_APPEAL_REQUESTED'], [], [], []]);
    expect(planFraudNotices({ prev: p.last(), view: p.view(), event: EVENT_INFO, nowMs: NOW_MS })).toBeNull();
    expect(p.last().requestVersion).toBe(2);
  });

  test('N-T16 ② 취소와 이용 제한은 결제자에게 결과를, 받은 사람에게는 취소된 수와 빠진 수를 나눠 알린다', () => {
    const cancelled = { cancelledTicketIds: ['t1'] };
    const p = play(payer(), { state: 'REJECTED' }, { actionResult: cancelled, objectionDueAtMs: NOW_MS + 30 * DAY, lockActive: false }, { actionResult: { ...cancelled, restrictedUntilMs: NOW_MS + 300 * DAY } }, { actionResult: { ...cancelled, restrictedUntilMs: NOW_MS + 300 * DAY } });
    expect(p.kinds.slice(1)).toEqual([['FRAUD_APPEAL_DECIDED'], ['FRAUD_ACTION_NOTICE', 'FRAUD_TRANSFER_LOCK_RELEASED'], ['FRAUD_ACTION_NOTICE'], []]);
    expect(p.steps[2]![0]!.vars).toMatchObject({ cancelledCount: 1 });
    expect(p.steps[3]![0]!.vars).toEqual(expect.not.objectContaining({ cancelledCount: expect.anything() }));
    const h = play(holder(), { actionResult: cancelled, excludedTicketIds: ['t2'] });
    expect(h.kinds).toEqual([['FRAUD_HOLDER_NOTICE'], ['FRAUD_HOLDER_RESULT']]);
    expect(h.steps[1]![0]!.vars).toMatchObject({ cancelledCount: 1, excludedCount: 1 });
  });

  test('N-T16 ③~⑤ 잠금이 풀리면 한 번 알리되, 입장이 시작됐거나 남은 표가 없으면 알리지 않고 상태만 바꾼다', () => {
    expect(play(payer(), { lockActive: false }, {}).kinds).toEqual([['FRAUD_APPEAL_REQUESTED'], ['FRAUD_TRANSFER_LOCK_RELEASED'], []]);
    const entered = play(payer(), { lockActive: false, atMs: EVENT_INFO.entryOpensAtMs });
    expect([entered.kinds[1], entered.last().notifiedLockActive]).toEqual([[], false]);
    const none = play(payer(), { lockActive: false, actionResult: { cancelledTicketIds: ['t1', 't2'] } });
    expect([none.kinds[1], none.last().notifiedLockActive]).toEqual([['FRAUD_ACTION_NOTICE'], false]);
  });

  test('이의 결과·이용 제한 풀림·우선 구매를 알리고, 기간이 끝나 저절로 끝난 제한은 풀었다고 알리지 않는다', () => {
    const restricted = { cancelledTicketIds: ['t1'], restrictedUntilMs: NOW_MS + 10 * DAY };
    const grant = { grantId: 'g1', price: 90_000, expiresAtMs: NOW_MS + 2 * DAY, status: 'OFFERED' };
    const p = play(payer(), { state: 'EXPIRED' }, { actionResult: restricted, objectionDueAtMs: NOW_MS + 30 * DAY }, { objectionState: 'ACCEPTED' }, { actionResult: { cancelledTicketIds: ['t1'] }, priorityPurchases: [grant] }, { priorityPurchases: [{ ...grant, status: 'EXPIRED' }] });
    expect(p.kinds.slice(3)).toEqual([['FRAUD_OBJECTION_DECIDED'], ['FRAUD_RESTRICTION_LIFTED', 'FRAUD_PRIORITY_PURCHASE'], []]);
    expect(p.steps[4]![1]!.discriminator).toBe('g1');
    expect(play(payer({ state: 'REJECTED' }), { actionResult: restricted }, { actionResult: { cancelledTicketIds: ['t1'] }, atMs: NOW_MS + 11 * DAY }).kinds.at(-1)).toEqual([]);
  });

  test('정상 종료한 사건과 이미 조치한 사건의 첫 사본에는 소명 요청을 보내지 않는다', () => {
    expect(play(payer({ caseStatus: 'CLEARED' })).kinds).toEqual([[]]);
    expect(play(payer({ state: 'REJECTED', actionResult: { cancelledTicketIds: ['t1'] } })).kinds).toEqual([['FRAUD_APPEAL_DECIDED', 'FRAUD_ACTION_NOTICE']]);
  });
});

describe('N-T16 문안(D24-20)', () => {
  const all = [
    ...play(payer(), { state: 'REJECTED' }, { actionResult: { cancelledTicketIds: ['t1'], restrictedUntilMs: NOW_MS + 9 * DAY }, objectionDueAtMs: NOW_MS + 30 * DAY, lockActive: false }, { objectionState: 'ACCEPTED' }, { actionResult: { cancelledTicketIds: ['t1'] }, priorityPurchases: [{ grantId: 'g', price: 90_000, expiresAtMs: NOW_MS + DAY, status: 'OFFERED' }] }).steps.flat(),
    ...play(holder(), { actionResult: { cancelledTicketIds: ['t1'] }, excludedTicketIds: ['t2'] }).steps.flat(),
  ];

  test('아홉 종류 모두 이메일 본문이 있고, 누구도 부정 예매자라고 부르지 않으며, 점수·다른 계정·탐지 규칙을 말하지 않는다', () => {
    expect(new Set(all.map((n) => n.kind)).size).toBe(9);
    for (const n of all) {
      const body = fraudEmailBodyOf(n.kind, n.vars, 'https://peaket.example/')!;
      const short = messageOf(n.kind, n.vars);
      expect(body, n.kind).toMatch(/공연: 겨울 콘서트.*\n[\s\S]*https:\/\/peaket\.example\/my\/appeals\//);
      const said = `${short.title} ${short.body} ${body}`.replace('돈이 오가지 않은 가족·지인 대리 예매는 부정 예매가 아닙니다.', '');
      expect(said, n.kind).not.toMatch(/부정|적발|의심|혐의|위반|점수|가중치|묶음|신호|다른 계정|undefined|NaN|Invalid/);
      // 잠금 화면에 보일 수 있는 짧은 글에는 사유와 결과를 풀어 쓰지 않는다
      expect(`${short.title} ${short.body}`, n.kind).not.toMatch(/매크로|봇|명의 대여|취소되었|취소했/);
    }
  });

  test('ADR-0173 결정 4 받은 사람의 글과 변수에는 사유 범주가 없고, 소명 요청은 사유·기한·잠금 범위를 모두 적는다', () => {
    for (const n of all.filter((x) => x.kind.startsWith('FRAUD_HOLDER'))) {
      expect(Object.keys(n.vars)).not.toContain('reasons');
      expect(fraudEmailBodyOf(n.kind, n.vars, 'https://peaket.example')).not.toMatch(/매크로|매수 제한/);
    }
    const body = fraudEmailBodyOf('FRAUD_APPEAL_REQUESTED', all[0]!.vars, 'https://peaket.example')!;
    for (const part of ['자동화 프로그램(매크로·봇), 1인 매수 제한 회피', '소명 기한:', '표 2장의 양도를 잠갔습니다', '늦어도', '양도만 막고, 입장과 본인 취소(보통의 취소 수수료가 붙습니다)는 됩니다', '아직 정해진 것은 없습니다']) expect(body).toContain(part);
  });
});

describe('ADR-0558 사본을 받아 알리고 전달 상태를 돌려준다', () => {
  async function stage() {
    const clock = fakeClock({ now: NOW_MS });
    const catalog = new MemoryCatalogRepository();
    const store = new MemoryFanNotifyStore();
    const inbox = new MemoryNotificationInboxStore();
    const mail = new FakeMailTransport();
    const views = new MemoryFraudAppealViews();
    const { eventId } = seedEvent(catalog);
    const recipients = new MemoryRecipientDirectory();
    const svc = await createService({
      name: 'core-svc',
      module: AppModule.register({
        memory: true, catalog,
        support: { views, now: () => clock.now() },
        notify: { fanNotify: { store, inboxStore: inbox, mail, push: new FakePushTransport(), recipients, optOutKey: OPTOUT_KEY, bookingCatalog: { getBookingNotice: async () => ({ ...EVENT_INFO, venueName: '홀', tierNames: {}, seller: null }) } } },
      } as never),
      env: { PEAKET_ENV: 'ci' }, clock, logDestination: logSinkUnit().stream, adminAuthz: new FakeIdentity(),
    });
    const notices = svc.app.get(FraudAppealNotices);
    svc.app.get(SupportAppeals).attachFraudNotices(notices);
    const me = fan();
    const accountId = me['x-user-id']!;
    recipients.rows.set(accountId, { accountId, email: 'fan@example.com', status: 'ACTIVE', verified: true, locale: 'ko' });
    const [, appeal] = supportViewServices({ views, restrictions: {} as never, notices, now: () => clock.now() });
    const caseId = randomUUID();
    const send = (o: Record<string, unknown> = {}): Promise<{ notice_delivery?: string; notice_delivered_at?: { seconds: number } }> =>
      new Promise((resolve, reject) => {
        const at = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: 0 });
        const request = { account_id: accountId, case_id: caseId, event_id: eventId, reason_categories: ['MACRO_BOT'], due_at: at(NOW_MS + 3 * DAY), locked_ticket_ids: ['t1'], state: 'FRAUD_APPEAL_VIEW_STATE_OPEN', version: 2, lock_active: true, lock_expires_at: at(NOW_MS + 14 * DAY), party: 'PAYER', case_status: 'APPEAL_PENDING', ...o };
        (appeal!.handlers.SetFraudAppealView as unknown as (c: unknown, cb: (e: unknown, v: never) => void) => void)({ request, metadata: new grpc.Metadata() }, (e, v) => (e ? reject(e) : resolve(v)));
      });
    const jobs = () => [...store.jobs.values()].filter((j) => j.kind.startsWith('FRAUD_'));
    return { clock, svc, store, inbox, mail, views, notices, me, accountId, caseId, send, jobs, worker: svc.app.get(FanNotificationWorker), close: () => svc.close() };
  }
  const PENDING = 'FRAUD_APPEAL_NOTICE_DELIVERY_PENDING';

  test('N-T16 ① 소명 요청은 이메일·웹 푸시 작업과 알림함 한 줄로 한 번만 가고, 같은 판을 다시 보내도 늘지 않는다', async () => {
    const s = await stage();
    try {
      expect((await s.send()).notice_delivery).toBe(PENDING);
      expect(s.jobs().map((j) => [j.kind, j.channel]).sort()).toEqual([['FRAUD_APPEAL_REQUESTED', 'EMAIL'], ['FRAUD_APPEAL_REQUESTED', 'WEB_PUSH']]);
      expect([...s.inbox.rows.values()].filter((r) => r.accountId === s.accountId)).toHaveLength(1);
      await s.send();
      await s.send({ version: 3 });
      expect(s.jobs()).toHaveLength(2);
      expect(s.jobs()[0]!.vars).toMatchObject({ productionName: '겨울 콘서트', url: `/my/appeals/${s.caseId}` });
      expect(await s.views.list(s.accountId)).toMatchObject([{ caseId: s.caseId, version: 3 }]);
    } finally {
      await s.close();
    }
  });

  test.each([
    ['메일 서버가 받음', { status: 'SENT', providerStatus: 'DELIVERED' }, 'DELIVERED'],
    ['보냈지만 결과를 모름', { status: 'SENT', providerStatus: null }, 'PENDING'],
    ['반송', { status: 'SENT', providerStatus: 'BOUNCED' }, 'FAILED'],
    ['끝내 못 보냄', { status: 'DEAD', providerStatus: null }, 'FAILED'],
  ] as const)('POL-046 ③ 이메일의 결과가 전달 상태로 ops-svc에 돌아간다: %s', async (_n, delivery, want) => {
    const s = await stage();
    try {
      await s.send();
      const email = s.jobs().find((j) => j.channel === 'EMAIL')!;
      await s.store.finishJob({ job: email, delivery: { dedupKey: email.dedupKey, deliveryId: randomUUID(), sentAt: new Date(NOW_MS + 1000), kind: email.kind, targetId: email.targetId, accountId: email.accountId, channel: 'EMAIL', providerMessageId: 'm', providerUpdatedAt: new Date(NOW_MS + 5000), createdAt: new Date(NOW_MS), ...delivery } as never });
      const r = await s.send();
      expect(r.notice_delivery).toBe(`FRAUD_APPEAL_NOTICE_DELIVERY_${want}`);
      expect(r.notice_delivered_at?.seconds).toBe(want === 'DELIVERED' ? (NOW_MS + 5000) / 1000 : undefined);
    } finally {
      await s.close();
    }
  });

  test('POL-046 ③ 본인이 소명 화면을 열면 전달이다. 목록 조회만으로는 아니고, 남의 요청은 404이며 다시 열어도 처음 때가 남는다', async () => {
    const s = await stage();
    try {
      await s.send();
      const get = (headers: Record<string, string>, method: 'GET' | 'POST', url: string) => s.svc.http.inject({ method, url, headers });
      expect((await get(s.me, 'GET', '/v1/fraud-appeal-requests')).statusCode).toBe(200);
      expect((await s.send()).notice_delivery).toBe(PENDING);
      const url = `/v1/fraud-appeal-requests/${s.caseId}/receipts`;
      expect((await get(fan(), 'POST', url)).statusCode).toBe(404);
      expect((await get({}, 'POST', url)).statusCode).toBe(401);
      expect((await s.send()).notice_delivery).toBe(PENDING);
      expect((await get(s.me, 'POST', url)).statusCode).toBe(204);
      s.clock.advance(DAY);
      expect((await get(s.me, 'POST', url)).statusCode).toBe(204);
      expect(await s.send()).toMatchObject({ notice_delivery: 'FRAUD_APPEAL_NOTICE_DELIVERY_DELIVERED', notice_delivered_at: { seconds: Math.floor(NOW_MS / 1000) } });
    } finally {
      await s.close();
    }
  });

  test('N-T16 ⑥ 이메일이 반송되고 화면도 열지 않았으면 문자로 한 번 더 보낸다. 켜지 않으면 만들지 않는다(다11)', async () => {
    const DAY_KST = Date.parse('2026-12-25T06:00:00Z'); // 한국 시각 15시
    const NIGHT_KST = Date.parse('2026-12-25T13:30:00Z'); // 22시 30분
    const run = async (o: { sms: boolean; at?: number; view?: Partial<FraudAppealSnapshot>; email?: Record<string, unknown> }) => {
      const now = o.at ?? DAY_KST;
      const store = new MemoryFanNotifyStore();
      const notices = new FraudAppealNotices({ store: new MemoryFraudNoticeStore(new MemoryNotificationIntakeWriter(store, new MemoryNotificationInboxStore()), store), deliveries: store, events: { find: async () => undefined }, clock: fakeClock({ now }), sms: o.sms });
      const v = payer({ dueAtMs: now + 3 * DAY });
      await notices.apply(v);
      const finish = (channel: string, delivery: Record<string, unknown>) => {
        const job = [...store.jobs.values()].find((j) => j.channel === channel)!;
        return store.finishJob({ job, delivery: { dedupKey: job.dedupKey, deliveryId: randomUUID(), sentAt: new Date(now), kind: job.kind, targetId: job.targetId, accountId: job.accountId, channel, providerMessageId: 'm', providerUpdatedAt: new Date(now), createdAt: new Date(now), status: 'SENT', ...delivery } as never });
      };
      await finish('EMAIL', o.email ?? { providerStatus: 'BOUNCED' });
      const seen = { ...v, ...o.view };
      return { v, seen, notices, finish, status: async () => (await notices.apply(seen)).status, sms: () => [...store.jobs.values()].filter((j) => j.channel === 'SMS') };
    };

    const off = await run({ sms: false });
    expect([await off.status(), off.sms().length]).toEqual(['FAILED', 0]);

    const on = await run({ sms: true });
    expect(await on.status()).toBe('PENDING'); // 문자를 보내는 중이다
    expect(await on.status()).toBe('PENDING');
    expect(on.sms()).toHaveLength(1);
    const text = fraudSmsBodyOf('FRAUD_APPEAL_REQUESTED', on.sms()[0]!.vars);
    expect(text).toContain('마이페이지의 소명');
    expect(text).not.toMatch(/https?:|매크로|부정/);
    await on.finish('SMS', { providerStatus: 'DELIVERED' });
    expect(await on.status()).toBe('DELIVERED');

    // 문자까지 닿지 않으면 실패다. 다시 만들지 않는다
    const both = await run({ sms: true });
    await both.status();
    await both.finish('SMS', { status: 'FAILED', providerStatus: null });
    expect([await both.status(), both.sms().length]).toEqual(['FAILED', 0]);

    // 이미 소명을 냈거나 조치가 끝난 사건에는 보내지 않는다
    for (const view of [{ state: 'SUBMITTED' as const }, { actionResult: { cancelledTicketIds: ['t1'] } }]) {
      const x = await run({ sms: true, view });
      await x.status();
      expect(x.sms(), JSON.stringify(view)).toHaveLength(0);
    }

    // 결과를 모르는 이메일은 24시간을 기다린 뒤에만, 닿은 이메일에는 보내지 않는다
    for (const [hours, providerStatus, want] of [[23, null, 0], [24, null, 1], [48, 'DELIVERED', 0]] as const) {
      const x = await run({ sms: true, email: { providerStatus, sentAt: new Date(DAY_KST - hours * 3_600_000) } });
      await x.status();
      expect(x.sms(), `${hours} ${providerStatus}`).toHaveLength(want);
    }

    // 밤이면 아침 8시로 미룬다
    const night = await run({ sms: true, at: NIGHT_KST });
    await night.status();
    expect(night.sms()[0]!.nextAttemptAt.toISOString()).toBe('2026-12-25T23:00:00.000Z');
  });

  test('N-T16 ⑥ 문자는 켰을 때만이다: 기본 설정은 꺼짐이고, 발송 워커는 소명 요청의 문자만 받아들인다', () => {
    expect([fraudSmsFromEnv({}), fraudSmsFromEnv({ PEAKET_NOTIFY_FRAUD_SMS: 'true' }), fraudSmsFromEnv({ PEAKET_NOTIFY_FRAUD_SMS: 'on' })]).toEqual([false, false, true]);
    expect(isSmsJobAllowed('FRAUD_APPEAL_REQUESTED', 'FRAUD_APPEAL_REQUESTED:c:2:a:SMS')).toBe(true);
    expect(isSmsJobAllowed('FRAUD_ACTION_NOTICE', 'FRAUD_ACTION_NOTICE:c:2:a:SMS')).toBe(false);
  });
});
