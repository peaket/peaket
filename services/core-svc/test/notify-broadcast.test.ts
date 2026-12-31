// 오픈 알림·취소표 알림의 대량 발송(notify §4.2·§5·§6, ADR-0557, FR-004·FR-018). 계획·보내기·낱건 발송을 메모리 저장소로 끝까지 돌린다.
// 가짜는 시계·메일·푸시 서비스·받는 사람 조회뿐이다. 외부로 보내지 않는다. 저장소 규칙은 계약 시험이 PostgreSQL과 함께 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { CoreEventSaleChangedHandler } from '../src/modules/catalog/inbound/event-sale-changed.handler.js';
import { BookingConfirmedHandler } from '../src/consumers/booking-confirmed.js';
import {
  BroadcastJobGuard,
  BroadcastPlanner,
  BroadcastSender,
  FanNotificationWorker,
  FanSubscriptions,
  MemoryBroadcastEvents,
  MemoryBroadcastStore,
  MemoryFanNotifyStore,
  MemoryNotificationEventDirectory,
  MemoryNotificationInboxStore,
  MemoryRecipientDirectory,
  PromNotifySignals,
  type NotificationIntake,
  type PushSendInput,
  type PushSendResult,
} from '../src/modules/notify/index.js';
import { subscriptionSmsFromEnv } from '../src/modules/notify/adapters/config.js';
import { broadcastVars, chunkSlotAt, planOpenWindow, type BroadcastEvent } from '../src/modules/notify/domain/broadcast.js';
import { smsBodyOf, messageOf, type SubscriptionChannel } from '../src/modules/notify/domain/fan-notify.js';
import { broadcastStoreContract } from './broadcast-store-contract.js';
import { OPTOUT_KEY, pushKeyPair, rfc8291Decrypt, seedEvent, vapidKeys } from './fan-notify-support.js';
import { seatsEventReaderFromEnv } from '../src/consumers/seats-event-reader.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const kst = (iso: string): number => Date.parse(`${iso}+09:00`);
/** 오픈은 20:00, 로비는 19:50(밤 21시 전), 공연은 두 달 뒤다 */
const OPEN = kst('2026-12-10T20:00:00');
const LOBBY = OPEN - 10 * MIN;

broadcastStoreContract('메모리', () => {
  const fan = new MemoryFanNotifyStore();
  return { fan, store: new MemoryBroadcastStore(fan) };
});

function harness(o: { openAt?: number; nowMs?: number; sms?: boolean } = {}) {
  const openAt = o.openAt ?? OPEN;
  const clock = fakeClock({ now: o.nowMs ?? openAt - 24 * HOUR });
  const repo = new MemoryCatalogRepository();
  const { productionId, eventId } = seedEvent(repo, { openAt: new Date(openAt), startsAt: new Date(openAt + 60 * 24 * HOUR) });
  const fan = new MemoryFanNotifyStore();
  const store = new MemoryBroadcastStore(fan);
  const events = new MemoryBroadcastEvents(repo, new MemoryNotificationEventDirectory(repo), fan);
  const recipients = new MemoryRecipientDirectory();
  const mails: { to: string; subject: string; body: string; at: number }[] = [];
  const texts: string[] = [];
  const pushes: (PushSendInput & { at: number })[] = [];
  const answers: (PushSendResult | Error)[] = [];
  const { registry } = new PlatformMetrics('core-svc');
  const signals = new PromNotifySignals();
  signals.register(registry);
  const vapid = vapidKeys();
  const push = {
    async send(input: PushSendInput): Promise<PushSendResult> {
      pushes.push({ ...input, at: clock.now() });
      const a = answers.shift() ?? { status: 201 };
      if (a instanceof Error) throw a;
      return a;
    },
  };
  const logs: Record<string, unknown>[] = [];
  const shared = { sms: o.sms ?? false, store, events, ledger: fan, recipients, clock, signals, log: (l: Record<string, unknown>) => logs.push(l) };
  const planner = new BroadcastPlanner({ ...shared, slotKey: OPTOUT_KEY });
  const sender = new BroadcastSender({ ...shared, push, vapid, topicKey: OPTOUT_KEY });
  const inbox = new MemoryNotificationInboxStore();
  const subscriptions = new FanSubscriptions({ store: fan, events: new MemoryNotificationEventDirectory(repo), clock, recipients });
  const worker = new FanNotificationWorker({
    store: fan,
    inbox,
    mail: { async send(m) { mails.push({ to: m.to, subject: m.subject, body: m.body, at: clock.now() }); return { providerMessageId: `m-${mails.length}` }; } },
    sms: { async send(m) { texts.push(m.body); return { providerMessageId: `s-${texts.length}` }; } },
    push,
    recipients,
    clock,
    optOutKey: OPTOUT_KEY,
    vapid,
    signals,
    broadcastGuard: new BroadcastJobGuard({ store, events }),
  });
  const devices = new Map<string, ReturnType<typeof pushKeyPair>>();
  const fanOf = async (s: { kind?: 'OPEN' | 'CANCELLATION'; verified?: boolean; nightPush?: boolean; channels?: SubscriptionChannel[]; push?: boolean } = {}): Promise<string> => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: s.verified ?? true, locale: 'ko', email: `${accountId}@fan.example`, phone: '+821012345678' });
    const now = new Date(clock.now());
    await fan.insertSubscription({ id: randomUUID(), accountId, eventId, kind: s.kind ?? 'OPEN', nightPush: s.nightPush ?? false, channels: s.channels ?? ['WEB_PUSH', 'INBOX'], sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: now, updatedAt: now });
    if (s.push !== false) {
      const keys = pushKeyPair();
      const id = randomUUID();
      devices.set(id, keys);
      fan.push.set(id, { id, accountId, endpoint: `https://fcm.googleapis.com/send/${id}`, endpointHash: id.replaceAll('-', '').padEnd(43, 'x'), service: 'FCM', p256dh: keys.p256dh, auth: keys.auth, expiresAt: null, boundAt: now, createdAt: now });
    }
    return accountId;
  };
  /** 운영과 같은 차례로 한 번 돈다: 계획 → 조각 → 낱건 */
  const step = async (): Promise<void> => {
    await planner.runOnce(new Date(clock.now()));
    while (await sender.runChunk());
    await worker.processRound(new Date(clock.now()));
  };
  const runTo = async (untilMs: number, stepMs = 30_000): Promise<void> => {
    while (clock.now() < untilMs) {
      clock.advance(Math.min(stepMs, untilMs - clock.now()));
      await step();
    }
  };
  const textOf = (p: PushSendInput): { title: string; body: string } => {
    const keys = devices.get(p.endpoint.split('/').at(-1)!)!;
    return JSON.parse(rfc8291Decrypt(p.body, keys)) as { title: string; body: string };
  };
  /** 매진이 풀렸다는 사건이 온 것 */
  const reopen = async (saleVersion: number): Promise<string> => {
    events.facts.set(eventId, { ...events.facts.get(eventId), saleState: 'ON_SALE' });
    return planner.saleReopened({ eventId, saleVersion });
  };
  return { clock, repo, productionId, eventId, fan, inbox, subscriptions, store, events, recipients, mails, texts, pushes, answers, registry, logs, planner, sender, worker, fanOf, step, runTo, textOf, reopen };
}

describe('추가 오픈 알림(ADR-0707)', () => {
  const EXTRA = OPEN + 3 * 24 * HOUR;
  const reserve = (t: ReturnType<typeof harness>, opensAtMs: number) => {
    const row = { id: randomUUID(), eventId: t.eventId, promoterId: randomUUID(), opensAt: new Date(opensAtMs), createdBy: randomUUID(), createdAt: new Date(t.clock.now()), cancelled: null };
    t.repo.extraOpens.push(row);
    return row;
  };
  const cancel = (t: ReturnType<typeof harness>, id: string) => {
    const i = t.repo.extraOpens.findIndex((x) => x.id === id);
    t.repo.extraOpens[i] = { ...t.repo.extraOpens[i]!, cancelled: { at: new Date(t.clock.now()), by: randomUUID(), side: 'PARTNER', reason: null } };
  };

  test('XO-T9 ① 취소표 알림을 신청한 사람에게만 하루 전 이메일과 20분 전 웹 푸시가 한 번씩 간다', async () => {
    const t = harness({ nowMs: EXTRA - 30 * HOUR });
    const waiting = await t.fanOf({ kind: 'CANCELLATION' });
    await t.fanOf({ kind: 'OPEN' });
    reserve(t, EXTRA);
    await t.runTo(EXTRA + HOUR);
    expect(t.mails.map((m) => [m.to, m.subject])).toEqual([[`${waiting}@fan.example`, '[피켓] 겨울 콘서트 추가 오픈은 12/13 20:00입니다']]);
    expect(t.mails[0]!.at).toBeGreaterThanOrEqual(EXTRA - 24 * HOUR);
    expect(t.mails[0]!.at).toBeLessThanOrEqual(EXTRA - 23 * HOUR + MIN);
    expect(t.pushes.map((p) => t.textOf(p).body)).toEqual(['12/13 20:00에 좌석이 더 열립니다. 지금 대기열에서 기다릴 수 있습니다.']);
    expect(t.pushes[0]!.at).toBeGreaterThanOrEqual(EXTRA - 20 * MIN);
    expect(t.pushes[0]!.at).toBeLessThanOrEqual(EXTRA - 18 * MIN);
    // 취소표 알림의 다섯 번에는 세지 않는다
    expect([...t.fan.subscriptions.values()].find((s) => s.accountId === waiting)).toMatchObject({ sentCount: 0, status: 'ACTIVE' });
  });

  test('XO-T9 ② 계획 뒤에 신청한 사람도 받고, 발송기가 하루 전을 놓쳤으면 바로 보낸다', async () => {
    const t = harness({ nowMs: EXTRA - 5 * HOUR });
    const early = await t.fanOf({ kind: 'CANCELLATION' });
    t.clock.advance(MIN);
    reserve(t, EXTRA);
    await t.runTo(EXTRA - 3 * HOUR);
    const late = await t.fanOf({ kind: 'CANCELLATION' });
    await t.runTo(EXTRA - HOUR);
    expect(t.mails.map((m) => m.to).sort()).toEqual([`${early}@fan.example`, `${late}@fan.example`].sort());
  });

  test('XO-T9 ③ 취소하면 아직 보내지 않은 것을 거두고, 다른 시각으로 다시 정하면 그 시각에 맞춰 다시 보낸다', async () => {
    const t = harness({ nowMs: EXTRA - 25 * HOUR });
    await t.fanOf({ kind: 'CANCELLATION' });
    const first = reserve(t, EXTRA);
    await t.runTo(EXTRA - 21 * HOUR);
    expect(t.mails).toHaveLength(1);
    cancel(t, first.id);
    await t.runTo(EXTRA + HOUR);
    expect(t.pushes).toEqual([]);
    const next = EXTRA + 30 * HOUR;
    reserve(t, next);
    await t.runTo(next);
    expect(t.mails.map((m) => m.subject).at(-1)).toBe('[피켓] 겨울 콘서트 추가 오픈은 12/15 02:00입니다');
    expect(t.mails).toHaveLength(2);
    // 밤이라 웹 푸시는 지금 규칙대로 보내지 않는다
    expect(t.pushes).toEqual([]);
  });
});

describe('오픈 알림', () => {
  test('N-T1 ⑩ 관제가 오픈을 미루면 신청한 사람에게 바로 한 번 알리고, 옛 시각의 안내는 거두고 새 시각에 맞춰 다시 보낸다(ADR-0706)', async () => {
    const t = harness();
    await t.fanOf();
    await t.runTo(OPEN - 5 * MIN);
    const [mailed, pushed] = [t.mails.length, t.pushes.length];
    const next = OPEN + 30 * MIN;
    const e = t.repo.events.get(t.eventId)!;
    t.repo.events.set(t.eventId, { ...e, openAt: new Date(next) });
    t.repo.openDelays.push({ id: randomUUID(), eventId: t.eventId, promoterId: randomUUID(), fromOpenAt: new Date(OPEN), toOpenAt: new Date(next), reason: '결제사 장애', partnerConfirmation: '확인', changedBy: randomUUID(), changedAt: new Date(t.clock.now()), auditSentAt: null, auditRefusedCount: 0, auditFailedAt: null });
    await t.runTo(OPEN);
    const news = { mails: t.mails.slice(mailed), pushes: t.pushes.slice(pushed) };
    expect(news.mails.map((m) => m.subject)).toContain('[피켓] 겨울 콘서트 오픈이 12/10 20:30로 미뤄졌습니다');
    expect(news.pushes.map((p) => [t.textOf(p).title, t.textOf(p).body])).toEqual([['겨울 콘서트 오픈이 미뤄졌습니다', '새 오픈은 12/10 20:30입니다. 이미 대기실에 들어온 분의 추첨 자격은 그대로입니다.']]);
    await t.runTo(next + HOUR);
    const delayedMails = t.mails.filter((m) => m.subject.includes('미뤄졌습니다'));
    expect(delayedMails).toHaveLength(1);
    // 새 대기실이 열리면 그 안내가 다시 한 번 간다
    const lobby = t.pushes.filter((p) => p.at >= next - 10 * MIN).map((p) => t.textOf(p).title);
    expect(lobby).toEqual(['겨울 콘서트 대기실이 열렸습니다']);
  });

  test('N-T1 ① 세 단계가 창 안에 한 번씩 가고 오픈 뒤에는 아무것도 가지 않는다', async () => {
    const t = harness();
    const verified = await t.fanOf();
    const unverified = await t.fanOf({ verified: false });
    await t.runTo(OPEN + HOUR);

    expect(t.mails.map((m) => m.to).sort()).toEqual([`${verified}@fan.example`, `${unverified}@fan.example`].sort());
    for (const m of t.mails) {
      expect(m.at).toBeGreaterThanOrEqual(LOBBY - 6 * HOUR);
      expect(m.at).toBeLessThanOrEqual(LOBBY - HOUR + MIN);
      expect(m.subject).toBe('[피켓] 겨울 콘서트 대기실이 12/10 19:50에 열립니다');
      expect(m.body).toContain('대기실은 19:50에 열리고, 판매는 20:00에 시작합니다.');
    }
    const bodyTo = (id: string) => t.mails.find((m) => m.to.startsWith(id))!.body;
    expect(bodyTo(unverified)).toContain('본인확인을 미리 마쳐 두세요');
    expect(bodyTo(verified)).not.toContain('본인확인');

    // 본인확인 안내는 마치지 않은 사람에게만, 로비 안내는 두 사람 모두에게
    const before = t.pushes.filter((p) => p.at < LOBBY);
    expect(before).toHaveLength(1);
    expect(t.textOf(before[0]!).body).toContain('휴대폰 본인확인을 마쳐야');
    const lobby = t.pushes.filter((p) => p.at >= LOBBY);
    expect(lobby).toHaveLength(2);
    for (const p of lobby) {
      expect(p.at).toBeGreaterThanOrEqual(LOBBY + MIN);
      expect(p.at).toBeLessThanOrEqual(OPEN - 3 * MIN);
      // 푸시 서비스도 오픈 뒤에는 전달하지 않는다
      expect(p.at + Number(p.headers.ttl) * 1_000).toBeLessThanOrEqual(OPEN);
      expect(t.textOf(p).title).toBe('겨울 콘서트 대기실이 열렸습니다');
    }
  });

  test('N-T1 ② 선착순 공연은 대기실 대신 오픈 시각을 안내한다', async () => {
    const t = harness();
    t.events.facts.set(t.eventId, { lobbyShuffle: false });
    await t.fanOf();
    await t.runTo(OPEN + HOUR);
    expect(t.mails.map((m) => m.subject)).toEqual(['[피켓] 겨울 콘서트 예매가 12/10 20:00에 열립니다']);
    expect(t.pushes).toHaveLength(1);
    expect(t.textOf(t.pushes[0]!).body).toBe('20:00 정각에 대기열이 열립니다. 공연 상세에서 사람 확인을 미리 마쳐 두세요.');
    expect(t.pushes[0]!.at).toBeLessThanOrEqual(OPEN - 3 * MIN);
  });

  test('N-T1 ③ 신청에 실은 받을 방법이 실제 발송까지 지켜진다: 고르지 않은 웹 푸시와 알림함에는 가지 않고 이메일은 늘 간다', async () => {
    const t = harness();
    const choose = async (channels: SubscriptionChannel[]): Promise<string> => {
      const accountId = await t.fanOf();
      await t.subscriptions.create(accountId, t.eventId, { kind: 'OPEN', channels });
      return accountId;
    };
    const inboxOnly = await choose(['INBOX']);
    const pushOnly = await choose(['WEB_PUSH']);
    await t.runTo(OPEN + HOUR);

    expect(t.mails.map((m) => m.to).sort()).toEqual([`${inboxOnly}@fan.example`, `${pushOnly}@fan.example`].sort());
    const pushedTo = new Set(t.pushes.map((p) => [...t.fan.push.values()].find((s) => s.endpoint === p.endpoint)?.accountId));
    expect([...pushedTo]).toEqual([pushOnly]);
    expect(new Set([...t.inbox.rows.values()].map((r) => r.accountId))).toEqual(new Set([inboxOnly]));
  });

  test('N-T3 밤에는 밤에도 받기를 켠 사람에게만 웹 푸시·문자를 보내고 이메일은 보낸다', async () => {
    const open = kst('2026-12-10T22:00:00');
    const t = harness({ openAt: open, sms: true });
    await t.fanOf({ channels: ['WEB_PUSH', 'PHONE'] });
    const night = await t.fanOf({ nightPush: true });
    await t.runTo(open + HOUR);
    expect(t.mails).toHaveLength(2);
    expect(t.pushes).toHaveLength(1);
    expect(t.fan.push.get(t.pushes[0]!.endpoint.split('/').at(-1)!)!.accountId).toBe(night);
    // 문자는 이메일과 같은 낮 시간의 단계라 한 번 간다. 주소는 싣지 않는다
    expect(t.texts).toHaveLength(1);
    expect(t.texts[0]).toContain('[피켓] 겨울 콘서트 대기실이 12/10 21:50에 열립니다');
    expect(t.texts[0]).not.toMatch(/https?:|\/events\//);
    expect(await t.registry.getSingleMetricAsString('notify_suppressed_total')).toContain('reason="night"} 1');
  });

  test('ADR-0557 신청 알림의 문자는 켜지 않으면 휴대폰 채널을 고른 사람에게도 가지 않고 이메일은 간다', async () => {
    expect([undefined, '', 'off', 'true', 'on'].map((v) => subscriptionSmsFromEnv({ PEAKET_NOTIFY_SUBSCRIPTION_SMS: v }))).toEqual([false, false, false, false, true]);
    const t = harness();
    await t.fanOf({ channels: ['PHONE'] });
    await t.runTo(LOBBY - 6 * HOUR - 5 * MIN);
    // 계획 뒤에 신청한 사람도 같다
    await t.fanOf({ channels: ['PHONE'] });
    await t.runTo(OPEN);
    expect(t.mails).toHaveLength(2);
    expect(t.texts).toEqual([]);
  });

  test('N-T9 ① 오픈이 미뤄지면 옛 발송을 거두고 새 시각으로 다시 보내며, 이미 받은 사람에게는 바뀌었다고 알린다', async () => {
    const t = harness();
    await t.fanOf();
    await t.runTo(LOBBY - 30 * MIN);
    expect(t.mails).toHaveLength(1);
    const later = OPEN + 24 * HOUR;
    const e = t.repo.events.get(t.eventId)!;
    t.repo.events.set(t.eventId, { ...e, openAt: new Date(later) });
    await t.runTo(later + HOUR);
    expect(t.mails).toHaveLength(2);
    expect(t.mails[1]!.subject).toContain('12/11 19:50');
    expect(t.mails[1]!.body).toMatch(/^오픈 시각이 바뀌었습니다\./);
    expect(t.pushes.map((p) => p.at >= later - 10 * MIN)).toEqual([true]);
  });

  test('N-T9 ②③ 오픈 전에 취소되면 이메일 한 통만, 판매 중지면 아무것도 보내지 않는다', async () => {
    const cancelled = harness();
    await cancelled.fanOf();
    await cancelled.runTo(LOBBY - 7 * HOUR);
    cancelled.repo.events.set(cancelled.eventId, { ...cancelled.repo.events.get(cancelled.eventId)!, status: 'CANCELLED' });
    await cancelled.runTo(OPEN + HOUR);
    expect(cancelled.mails.map((m) => m.subject)).toEqual(['[피켓] 겨울 콘서트 회차가 취소되었습니다']);
    expect(cancelled.pushes).toEqual([]);

    const suspended = harness();
    await suspended.fanOf();
    await suspended.runTo(LOBBY - 6 * HOUR - 5 * MIN);
    expect(suspended.store.rows).toHaveLength(1);
    suspended.repo.productions.set(suspended.productionId, { ...suspended.repo.productions.get(suspended.productionId)!, saleReview: 'SUSPENDED' });
    await suspended.runTo(OPEN + HOUR);
    expect([...suspended.mails, ...suspended.pushes]).toEqual([]);
    expect(suspended.store.rows.map((r) => r.status)).toEqual(['CANCELLED']);
  });

  test('N-T9 ④ 계획 뒤에 신청한 사람도 받고, 해지한 사람은 받지 않는다', async () => {
    const t = harness();
    const gone = await t.fanOf();
    await t.runTo(LOBBY - 6 * HOUR - 5 * MIN);
    await t.fan.deleteSubscription(gone, t.eventId, 'OPEN');
    await t.runTo(LOBBY - 20 * MIN);
    expect(t.mails).toEqual([]);
    const late = await t.fanOf();
    await t.runTo(LOBBY - 18 * MIN);
    expect(t.mails.map((m) => m.to)).toEqual([`${late}@fan.example`]);
    await t.runTo(OPEN + HOUR);
    expect(t.mails).toHaveLength(1);
    expect(t.pushes).toHaveLength(1);
  });

  test('N-T9 ⑥ 늦게 승인된 회차는 창을 지금부터로 당기고, 오픈이 코앞이면 보내지 않는다', () => {
    const e: BroadcastEvent = { eventId: randomUUID(), title: '겨울 콘서트', openAt: new Date(OPEN), startsAt: new Date(OPEN + 60 * 24 * HOUR), lobbyShuffle: true, lobbyMinutes: 10, status: 'SCHEDULED', onSale: true, saleState: null , extraOpenAt: null};
    const now = new Date(LOBBY - 30 * MIN);
    // 초당 50통이면 6만 통은 20분이다. 로비 개방 전에 끝난다
    expect(planOpenWindow('OPEN_EMAIL', e, now, 60_000)).toEqual({ start: now, end: new Date(LOBBY - 10 * MIN), expiresAt: new Date(OPEN) });
    expect(planOpenWindow('OPEN_EMAIL', e, now, 10_000_000)!.end).toEqual(new Date(LOBBY));
    expect(planOpenWindow('OPEN_EMAIL', e, new Date(OPEN - 5 * MIN), 1)).toBeNull();
    expect(planOpenWindow('OPEN_LOBBY_PUSH', e, new Date(OPEN - 3 * MIN), 1)).toBeNull();
    expect(planOpenWindow('OPEN_EMAIL', e, new Date(LOBBY - 6 * HOUR - 11 * MIN), 1)).toBeNull();
    // 로비 리드가 가장 짧거나 길어도 창은 오픈 전에 끝난다
    for (const lobbyMinutes of [0, 1, 4, 5, 60]) {
      const ev = { ...e, lobbyMinutes };
      const w = planOpenWindow('OPEN_LOBBY_PUSH', ev, new Date(OPEN - lobbyMinutes * MIN - 5 * MIN), 1) ?? planOpenWindow('OPEN_LOBBY_PUSH', ev, new Date(OPEN - 13 * MIN), 1)!;
      expect(w.start < w.end && w.end.getTime() <= OPEN - 2 * MIN, `로비 ${lobbyMinutes}분`).toBe(true);
    }
    // 조각은 창 안에 흩어진다
    const slots = Array.from({ length: 200 }, (_, i) => chunkSlotAt(OPTOUT_KEY, 'seed', i, { start: now, end: new Date(LOBBY) }).getTime());
    expect(Math.min(...slots)).toBeGreaterThanOrEqual(now.getTime());
    expect(Math.max(...slots)).toBeLessThan(LOBBY);
    expect(new Set(slots.map((s) => Math.floor((s - now.getTime()) / (3 * MIN)))).size).toBe(10);
  });

  test('N-T1 ③ 공연 이름에 전화번호·주소 꼴이 있으면 이름 없이 보내고, 문자에는 링크를 싣지 않는다', () => {
    const e: BroadcastEvent = { eventId: randomUUID(), title: '문의 010-1234-5678', openAt: new Date(OPEN), startsAt: new Date(OPEN), lobbyShuffle: true, lobbyMinutes: 10, status: 'SCHEDULED', onSale: true, saleState: 'ON_SALE' , extraOpenAt: null};
    expect(broadcastVars('OPEN_LOBBY_PUSH', e, { verified: true }).title).toBe('신청하신 공연 대기실이 열렸습니다');
    const vars = broadcastVars('CANCEL_EMAIL', { ...e, title: '겨울 https://bit.ly/x 콘서트' }, { verified: true });
    expect(smsBodyOf(messageOf('CANCELLATION_ALERT', vars))).toMatch(/^\[피켓\] 겨울 콘서트 취소표가 나왔습니다\n/);
  });
});

describe('취소표 알림', () => {
  const NOON = kst('2026-12-20T12:00:00');
  const start = () => harness({ openAt: kst('2026-12-10T20:00:00'), nowMs: NOON });

  test('N-T10 ① 매진이 풀릴 때마다 최대 10분에 한 번, 다섯 번까지만 보내고 신청을 끝낸다', async () => {
    const t = start();
    const accountId = await t.fanOf({ kind: 'CANCELLATION' });
    await t.runTo(NOON + MIN);
    for (let v = 1; v <= 40; v += 1) {
      await t.reopen(v);
      await t.runTo(t.clock.now() + 2 * MIN);
    }
    expect(t.mails).toHaveLength(5);
    expect(t.pushes).toHaveLength(5);
    for (let i = 1; i < 5; i += 1) expect(t.mails[i]!.at - t.mails[i - 1]!.at).toBeGreaterThanOrEqual(8 * MIN);
    expect(t.mails[3]!.body).not.toContain('신청을 마쳤습니다');
    expect(t.mails[4]!.body).toContain('취소표 알림을 5번 보내 신청을 마쳤습니다');
    expect(await t.fan.findSubscription(accountId, t.eventId, 'CANCELLATION')).toMatchObject({ sentCount: 5, status: 'ENDED', endReason: 'SENT_MAX' });
  });

  test('N-T10 ② 보내기 전에 다시 매진되면 보내지 않고 횟수도 세지 않는다. 남은 좌석이 홀드 중이면 기다린다', async () => {
    const t = start();
    const accountId = await t.fanOf({ kind: 'CANCELLATION' });
    await t.runTo(NOON + MIN);
    await t.reopen(1);
    t.events.facts.set(t.eventId, { saleState: 'ALL_HELD' });
    await t.runTo(NOON + 5 * MIN);
    expect([...t.mails, ...t.pushes]).toEqual([]);
    t.events.facts.set(t.eventId, { saleState: 'SOLD_OUT' });
    await t.runTo(NOON + 40 * MIN);
    expect([...t.mails, ...t.pushes]).toEqual([]);
    expect((await t.fan.findSubscription(accountId, t.eventId, 'CANCELLATION'))!.sentCount).toBe(0);
    expect(t.store.rows.map((r) => r.status)).toEqual(['CANCELLED', 'CANCELLED']);

    // 낱건 작업을 만든 뒤 보내기 직전에 매진돼도 가지 않는다
    await t.reopen(2);
    await t.planner.runOnce(new Date(t.clock.now()));
    t.clock.advance(2 * MIN);
    while (await t.sender.runChunk());
    expect(t.fan.jobs.size).toBe(1);
    t.events.facts.set(t.eventId, { saleState: 'SOLD_OUT' });
    await t.worker.processRound(new Date(t.clock.now()));
    expect(t.mails).toEqual([]);
    expect(t.fan.jobs.size).toBe(0);
  });

  test('N-T10 ③ 예매하면 BOOKED, 판매가 끝나면 SALE_ENDED로 끝나 더 보내지 않는다', async () => {
    const t = start();
    const booked = await t.fanOf({ kind: 'CANCELLATION' });
    const waiting = await t.fanOf({ kind: 'CANCELLATION' });
    const intake = { bookingConfirmed: async () => ({ created: 0, duplicate: 0 }) } as unknown as NotificationIntake;
    const confirmed = { type: 'CONFIRMED', orderId: randomUUID(), eventId: t.eventId, accountId: booked, eventKey: randomUUID(), occurredAtMs: NOON + 1, amount: 1, items: [] };
    await new BookingConfirmedHandler(intake, undefined, t.events).handle(confirmed);
    expect(await t.fan.findSubscription(booked, t.eventId, 'CANCELLATION')).toMatchObject({ status: 'ENDED', endReason: 'BOOKED' });
    await t.runTo(NOON + MIN);
    await t.reopen(1);
    await t.runTo(NOON + 5 * MIN);
    expect(t.mails.map((m) => m.to)).toEqual([`${waiting}@fan.example`]);

    t.clock.advance(t.repo.events.get(t.eventId)!.startsAt.getTime() - 24 * HOUR - t.clock.now());
    await t.reopen(2);
    await t.runTo(t.clock.now() + 5 * MIN);
    expect(t.mails).toHaveLength(1);
    expect(await t.fan.findSubscription(waiting, t.eventId, 'CANCELLATION')).toMatchObject({ status: 'ENDED', endReason: 'SALE_ENDED' });
  });

  test('N-T10 ④ SOLD_OUT에서 ON_SALE로 바뀐 사건만 차례를 부르고, 다시 받은 사건에도 부른다', async () => {
    const calls: unknown[] = [];
    // DrizzleEventSaleStateStore와 같은 규칙의 사본 하나. 판이 클 때만 쓴다
    let copy: { status: string; version: number } | undefined = { status: 'SOLD_OUT', version: 3 };
    let known = true;
    const saleStore = {
      current: async () => copy as never,
      apply: async (e: { status: string; version: number }) => {
        if (!known) return 'unknown' as const;
        if (copy && e.version <= copy.version) return 'stale' as const;
        copy = { status: e.status, version: e.version };
        return 'applied' as const;
      },
    };
    const handler = new CoreEventSaleChangedHandler(saleStore, seatsEventReaderFromEnv({ PEAKET_ENV: 'local' }), { onReopened: async (e) => calls.push(e) });
    const eventId = randomUUID();
    const send = async (previousStatus: string, status: string, version: number) =>
      handler.handle(await handler.decode({ topic: 'trade.seats', partition: 0, offset: 0n, key: eventId, headers: {}, value: Buffer.from(JSON.stringify({ eventId, status, previousStatus, version, changedAt: '2026-12-20T03:00:00Z', eventKey: randomUUID() })) } as never));
    await send('SOLD_OUT', 'ON_SALE', 4);
    await send('SOLD_OUT', 'ON_SALE', 4);
    // 등급 매진만 바뀐 판: 상태는 그대로인데 previousStatus에 SOLD_OUT이 남아 온다
    await send('SOLD_OUT', 'ON_SALE', 5);
    await send('ON_SALE', 'ALL_HELD', 6);
    await send('ALL_HELD', 'ON_SALE', 7);
    await send('ON_SALE', 'SOLD_OUT', 8);
    await send('SOLD_OUT', 'ON_SALE', 9);
    // 사이 판이 빠졌으면 풀린 것으로 본다
    await send('SOLD_OUT', 'ON_SALE', 12);
    expect(calls).toEqual([4, 4, 9, 12].map((saleVersion) => ({ eventId, saleVersion })));
    // core에 없는 회차
    known = false;
    await send('SOLD_OUT', 'ON_SALE', 20);
    expect(calls).toHaveLength(4);
  });
});

describe('실패와 다시 시작', () => {
  const NOON = kst('2026-12-20T12:00:00');

  test('N-T7 ① 의존 서비스가 답하지 않아 조각이 끊겨도 뒤에 잇고, 한 사람에게 한 번만 간다', async () => {
    const t = harness({ nowMs: NOON });
    for (let i = 0; i < 230; i += 1) await t.fanOf({ kind: 'CANCELLATION' });
    await t.runTo(NOON + MIN);
    // 둘째 묶음을 적기 전에 죽는다
    const checkpoint = t.store.checkpoint.bind(t.store);
    let n = 0;
    t.store.checkpoint = async (...a) => {
      n += 1;
      if (n === 2) throw new Error('db-down');
      return checkpoint(...a);
    };
    await t.reopen(1);
    await t.runTo(NOON + 10 * MIN);
    expect(t.mails).toHaveLength(230);
    expect(new Set(t.mails.map((m) => m.to)).size).toBe(230);
    expect([...t.fan.subscriptions.values()].every((s) => s.sentCount === 1)).toBe(true);
    // 웹 푸시는 마지막 체크포인트 뒤 100명까지만 다시 갈 수 있다
    expect(new Set(t.pushes.map((p) => p.endpoint)).size).toBe(230);
    expect(t.pushes.length).toBeLessThanOrEqual(330);
    expect(t.logs.filter((l) => l.kind === 'notify-broadcast-chunk-error')).toHaveLength(1);
  });

  test('N-T7 ② 푸시 서비스의 429·5xx는 낱건으로 다시 보내고 410은 구독을 지운다', async () => {
    const t = harness({ nowMs: NOON });
    await t.fanOf({ kind: 'CANCELLATION' });
    await t.runTo(NOON + MIN);
    t.answers.push({ status: 503 });
    await t.reopen(1);
    await t.runTo(NOON + 6 * MIN);
    expect(t.pushes).toHaveLength(2);
    t.answers.push({ status: 410 });
    await t.reopen(2);
    await t.runTo(NOON + 20 * MIN);
    expect(t.pushes).toHaveLength(3);
    expect(t.fan.push.size).toBe(0);
    expect(t.mails).toHaveLength(2);
  });

  test('N-T7 ③ 쓸모 기한이 지난 조각은 보내지 않고 못 보낸 수를 센다', async () => {
    const t = harness({ nowMs: NOON });
    await t.fanOf({ kind: 'CANCELLATION' });
    t.clock.advance(MIN);
    await t.reopen(1);
    await t.planner.runOnce(new Date(t.clock.now()));
    // 발송기가 한 시간 멈춰 있었다. 그동안 지표는 밀린 시간을 낸다
    t.clock.advance(HOUR);
    await t.planner.runOnce(new Date(t.clock.now()));
    expect(await t.registry.getSingleMetricAsString('notify_broadcast_behind_seconds')).toMatch(/phase="CANCEL_PUSH",event_id="[0-9a-f-]+"\} 3[56]\d\d/);
    while (await t.sender.runChunk());
    expect([...t.mails, ...t.pushes]).toEqual([]);
    const metric = await t.registry.getSingleMetricAsString('notify_broadcast_expired_total');
    expect(metric).toContain('phase="CANCEL_PUSH"} 1');
    expect(metric).toContain('phase="CANCEL_EMAIL"} 1');
    await t.planner.runOnce(new Date(t.clock.now()));
    expect(await t.registry.getSingleMetricAsString('notify_broadcast_behind_seconds')).not.toContain('event_id=');
  });
});
