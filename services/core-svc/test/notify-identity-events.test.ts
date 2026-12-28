// BAT-455 N-T23: 로그인 수단 연결·해제 안내(I-T34)와 계정 병합 설정 이동(POL-034).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  type FanNotifyWiring,
} from '../src/modules/notify/index.js';
import { daytimeKst, isSubscriptionNotice, messageOf, WEB_PUSH_PRIMARY_KINDS } from '../src/modules/notify/domain/fan-notify.js';
import { notificationInboxCategoryOf } from '../src/modules/notify/domain/notification-inbox.js';
import { NotificationIntake } from '../src/modules/notify/application/notification-intake.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

const store = new MemoryFanNotifyStore();
const mail = new FakeMailTransport();
const push = new FakePushTransport();
const recipients = new MemoryRecipientDirectory();
const clock = fakeClock({ now: NOW_MS });
const wiring: FanNotifyWiring = { store, mail, push, recipients, optOutKey: OPTOUT_KEY, vapid: vapidKeys(), lookup: async () => [{ address: '142.250.196.110', family: 4 }] };
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, notify: { fanNotify: wiring } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});

const identityEvent = (body: Record<string, unknown>) =>
  svc.http.inject({ method: 'POST', url: '/internal/v1/notify/identity-events', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('N-T23 로그인 수단 변경·계정 병합', () => {
  test('N-T23 ① 같은 연결 사건은 한 번만 적고 이메일·웹 푸시로 한 번 보낸다', async () => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com' });
    const key = pushKeyPair();
    store.push.set('p1', {
      id: 'p1', accountId, endpoint: 'https://fcm.googleapis.com/send/i', endpointHash: 'i'.repeat(43), service: 'FCM',
      p256dh: key.p256dh, auth: key.auth, expiresAt: null, boundAt: new Date(NOW_MS), createdAt: new Date(NOW_MS),
    });
    const event = { type: 'LOGIN_METHOD_CHANGED', eventKey: randomUUID(), accountId, change: 'LINKED', provider: 'google', occurredAtMs: NOW_MS };
    expect((await identityEvent(event)).statusCode).toBe(202);
    expect((await identityEvent(event)).statusCode).toBe(202);
    expect(store.jobs.size).toBe(2); // EMAIL·WEB_PUSH

    push.responses.push(201);
    const worker = svc.app.get(FanNotificationWorker);
    expect(await worker.processDue(new Date(NOW_MS))).toMatchObject({ sent: 2 });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.subject).toBe('로그인 수단을 연결했습니다');
    expect(push.sent).toHaveLength(1);

    expect((await identityEvent({ ...event, change: 'UNLINKED', eventKey: randomUUID() })).statusCode).toBe(202);
    push.responses.push(201);
    await worker.processDue(new Date(NOW_MS));
    expect(mail.sent.at(-1)!.subject).toBe('로그인 수단을 해제했습니다');
  });

  test('N-T23 ② 병합은 흡수 계정의 신청·구독을 대표 계정으로 옮기고 겹치면 하나만 남긴다', async () => {
    const primary = randomUUID();
    const absorbed = randomUUID();
    recipients.rows.set(primary, { accountId: primary, status: 'ACTIVE', verified: true, locale: 'ko', email: 'primary@example.com' });
    const eventId = randomUUID();
    const base = { nightPush: false, sentCount: 0, status: 'ACTIVE' as const, endReason: null, createdAt: new Date(NOW_MS), updatedAt: new Date(NOW_MS) };
    store.subscriptions.set(`${absorbed}:${eventId}:OPEN`, { ...base, id: 's-absorbed', accountId: absorbed, eventId, kind: 'OPEN' });
    store.subscriptions.set(`${primary}:${eventId}:CANCELLATION`, { ...base, id: 's-primary', accountId: primary, eventId, kind: 'CANCELLATION', sentCount: 2 });
    store.subscriptions.set(`${absorbed}:${eventId}:CANCELLATION`, { ...base, id: 's-dup', accountId: absorbed, eventId, kind: 'CANCELLATION', sentCount: 4 });
    const k = pushKeyPair();
    store.push.set('push-absorbed', {
      id: 'push-absorbed', accountId: absorbed, endpoint: 'https://fcm.googleapis.com/send/m', endpointHash: 'm'.repeat(43), service: 'FCM',
      p256dh: k.p256dh, auth: k.auth, expiresAt: null, boundAt: new Date(NOW_MS), createdAt: new Date(NOW_MS),
    });

    const r = await identityEvent({ type: 'ACCOUNT_MERGED', eventKey: randomUUID(), primaryAccountId: primary, mergedAccountId: absorbed, occurredAtMs: NOW_MS });
    expect(r.statusCode).toBe(202);
    expect(store.subscriptions.has(`${absorbed}:${eventId}:OPEN`)).toBe(false);
    expect(store.subscriptions.has(`${absorbed}:${eventId}:CANCELLATION`)).toBe(false);
    expect(store.subscriptions.get(`${primary}:${eventId}:OPEN`)).toMatchObject({ accountId: primary, kind: 'OPEN' });
    expect(store.subscriptions.get(`${primary}:${eventId}:CANCELLATION`)).toMatchObject({ accountId: primary, sentCount: 4 });
    expect(store.push.get('push-absorbed')).toMatchObject({ accountId: primary });

    // 대표 계정 이메일과 옮긴 웹 푸시로 완료 통지 job이 적힌다
    const keys = [...store.jobs.keys()];
    expect(keys.some((x) => x.includes('ACCOUNT_MERGED') && x.endsWith(':EMAIL'))).toBe(true);
    expect(keys.some((x) => x.includes('ACCOUNT_MERGED') && x.endsWith(':WEB_PUSH'))).toBe(true);
    push.responses.push(201);
    await svc.app.get(FanNotificationWorker).processDue(new Date(NOW_MS));
    expect(mail.sent.some((m) => m.subject.includes('계정을 합쳤습니다'))).toBe(true);
    expect(push.sent.some((p) => p.endpoint.includes('fcm.googleapis.com'))).toBe(true);
  });

  test('N-T40 [ASVS v5.0.0-6.3.5] 새 기기 로그인은 계정 이메일과 웹 푸시로 한 번 알리고, 알림함의 보안 칸에 남으며, 문자로는 보내지 않는다', async () => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'owner@example.com' });
    const key = pushKeyPair();
    store.push.set('p-device', {
      id: 'p-device', accountId, endpoint: 'https://fcm.googleapis.com/send/d', endpointHash: 'd'.repeat(43), service: 'FCM',
      p256dh: key.p256dh, auth: key.auth, expiresAt: null, boundAt: new Date(NOW_MS), createdAt: new Date(NOW_MS),
    });
    const intake = svc.app.get(NotificationIntake);
    const e = { eventKey: randomUUID(), accountId, deviceLabel: 'Chrome · Windows', occurredAt: '2026-12-24T03:05:00.000Z' };
    expect(await intake.newDeviceLogin(e)).toEqual({ created: 2, duplicate: 0 });
    expect(await intake.newDeviceLogin(e)).toEqual({ created: 0, duplicate: 2 });
    const [mailBefore, pushBefore] = [mail.sent.length, push.sent.length];
    push.responses.push(201);
    await svc.app.get(FanNotificationWorker).processDue(new Date(NOW_MS));
    expect(mail.sent.length - mailBefore).toBe(1);
    expect(push.sent.length - pushBefore).toBe(1);
    expect(mail.sent.at(-1)!.subject).toBe('새 기기에서 로그인했습니다');
    const msg = messageOf('NEW_DEVICE_LOGIN', { deviceLabel: e.deviceLabel, loggedInAt: e.occurredAt });
    expect(msg.body).toMatch(/12:05.*Chrome · Windows 기기에서 로그인했습니다/);
    expect(msg.url).toBe('/my/settings');
    expect(messageOf('NEW_DEVICE_LOGIN', { loggedInAt: e.occurredAt }).body).toContain('새 기기에서 로그인했습니다');
    expect(notificationInboxCategoryOf('NEW_DEVICE_LOGIN')).toBe('SECURITY');
    // 신청·광고가 아닌 거래·안전 알림이라 끄는 길이 없고, 웹 푸시가 실패해도 문자 비용을 쓰지 않는다(d5 §9.1 채널 칸)
    expect(isSubscriptionNotice('NEW_DEVICE_LOGIN')).toBe(false);
    expect(WEB_PUSH_PRIMARY_KINDS.has('NEW_DEVICE_LOGIN')).toBe(false);
  });

  test('N-T42 광고 수신 동의·철회의 처리 결과를 밤에도 이메일과 웹 푸시로 한 번 알린다. 전송자 명칭·한국 날짜·결과를 싣고 광고 동의가 없어도 간다', async () => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'consent@example.com', adConsent: false });
    const key = pushKeyPair();
    store.push.set('p-consent', {
      id: 'p-consent', accountId, endpoint: 'https://fcm.googleapis.com/send/c', endpointHash: 'c'.repeat(43), service: 'FCM',
      p256dh: key.p256dh, auth: key.auth, expiresAt: null, boundAt: new Date(NOW_MS), createdAt: new Date(NOW_MS),
    });
    const intake = svc.app.get(NotificationIntake);
    // UTC로는 11월 5일이지만 한국 날짜는 6일이다. 발송이 사흘 막혔다가 밤에 풀려도 버리지 않는다
    const occurredAt = '2026-11-05T15:30:00.000Z';
    const night = new Date('2026-11-08T15:30:00.000Z');
    for (const [change, title, sentence] of [
      ['GRANTED', '광고성 정보 수신 동의를 처리했습니다', /피켓\(PEAKET\)이 2026년 11월 6일에 하신 광고성 정보 수신 동의를 처리했습니다/],
      ['WITHDRAWN', '광고성 정보 수신 동의를 철회했습니다', /피켓\(PEAKET\)이 2026년 11월 6일에 하신 광고성 정보 수신 동의 철회를 처리했습니다/],
    ] as const) {
      const e = { eventKey: randomUUID(), accountId, change, occurredAt };
      expect(await intake.adConsentChanged(e)).toEqual({ created: 2, duplicate: 0 });
      expect(await intake.adConsentChanged(e)).toEqual({ created: 0, duplicate: 2 });
      const [mailBefore, pushBefore] = [mail.sent.length, push.sent.length];
      push.responses.push(201);
      await svc.app.get(FanNotificationWorker).processDue(night);
      expect(mail.sent.length - mailBefore).toBe(1);
      expect(push.sent.length - pushBefore).toBe(1);
      expect(mail.sent.at(-1)!).toMatchObject({ to: 'consent@example.com', subject: title });
      expect(mail.sent.at(-1)!.body).toMatch(sentence);
      expect(mail.sent.at(-1)!.subject).not.toContain('(광고)');
    }
    expect(messageOf('AD_CONSENT_RESULT', { change: 'WITHDRAWN', decidedAt: occurredAt }).url).toBe('/my/settings');
    // 날짜를 읽지 못해도 던지지 않는다(던지면 알림 작업이 끝내 나가지 못한다)
    expect(messageOf('AD_CONSENT_RESULT', { change: 'WITHDRAWN', decidedAt: '날짜 아님' }).body).toContain('피켓(PEAKET)이 최근에 하신');
    expect(notificationInboxCategoryOf('AD_CONSENT_RESULT')).toBe('SECURITY');
    expect(isSubscriptionNotice('AD_CONSENT_RESULT')).toBe(false);
    await expect(intake.adConsentChanged({ eventKey: randomUUID(), accountId, change: 'GRANTED', occurredAt: '어제' })).rejects.toThrow();
  });

  test('N-T43 2년마다 하는 동의 확인은 동의한 날과 끄는 방법을 실어 한 번 보내고, 메일에서 로그인 없이 거부할 수 있으며, 밤이면 아침 8시로 미룬다', async () => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'two-years@example.com', adConsent: true });
    const intake = svc.app.get(NotificationIntake);
    const e = { eventKey: randomUUID(), accountId, change: 'RECONFIRM_DUE' as const, agreedAt: '2024-12-04T16:00:00.000Z', occurredAt: '2026-11-05T00:00:00.000Z' };
    expect(await intake.adConsentChanged(e)).toEqual({ created: 2, duplicate: 0 });
    expect(await intake.adConsentChanged(e)).toEqual({ created: 0, duplicate: 2 });
    await svc.app.get(FanNotificationWorker).processDue(new Date(NOW_MS));
    const [sent, ...more] = mail.sent.filter((m) => m.to === 'two-years@example.com');
    expect(more).toEqual([]);
    expect(sent!.subject).toBe('광고성 정보 수신 동의를 확인해 주세요');
    expect(sent!.body).toMatch(/피켓\(PEAKET\)이 2024년 12월 5일에 받은 광고성 정보 수신 동의가 곧 2년이 됩니다/);
    expect(sent!.headers['list-unsubscribe']).toMatch(/\/v1\/subscription-opt-outs\/[A-Za-z0-9_-]+>$/);
    expect(sent!.headers['list-unsubscribe-post']).toBe('List-Unsubscribe=One-Click');
    expect(notificationInboxCategoryOf('AD_CONSENT_RECONFIRM')).toBe('SECURITY');
    // 동의한 날이 없으면 알릴 수 없다
    await expect(intake.adConsentChanged({ ...e, eventKey: randomUUID(), agreedAt: undefined })).rejects.toThrow();

    const kst = (iso: string) => Date.parse(`${iso}+09:00`);
    expect(daytimeKst(kst('2026-11-05T09:00:00'))).toBe(kst('2026-11-05T09:00:00'));
    expect(daytimeKst(kst('2026-11-05T21:00:00'))).toBe(kst('2026-11-06T08:00:00'));
    expect(daytimeKst(kst('2026-11-06T04:30:00'))).toBe(kst('2026-11-06T08:00:00'));
  });

  test('N-T44 ① 본인확인 유효기간 안내는 같은 사건에 한 번만 이메일과 웹 푸시로 가고, 끝나는 한국 날짜를 싣는다', async () => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'renewal@example.com', adConsent: false });
    const intake = svc.app.get(NotificationIntake);
    const ends = new Date(NOW_MS + 30 * 86_400_000).toISOString();
    const e = { eventKey: randomUUID(), accountId, expiresAt: ends, occurredAt: new Date(NOW_MS).toISOString() };
    expect(await intake.verificationExpiring(e)).toEqual({ created: 2, duplicate: 0 });
    expect(await intake.verificationExpiring(e)).toEqual({ created: 0, duplicate: 2 });
    await svc.app.get(FanNotificationWorker).processDue(new Date(daytimeKst(NOW_MS)));
    const [sent, ...more] = mail.sent.filter((m) => m.to === 'renewal@example.com');
    expect(more).toEqual([]);
    const [y, m, d] = new Date(Date.parse(ends) + 9 * 3_600_000).toISOString().slice(0, 10).split('-').map(Number);
    expect(sent!.subject).toBe('휴대폰 본인확인의 유효기간이 곧 끝납니다');
    expect(sent!.body).toContain(`${y}년 ${m}월 ${d}일에 끝납니다. 그 뒤에는 다시 본인확인해야 예매 대기열에 들어갈 수 있습니다`);
    expect(sent!.headers['list-unsubscribe']).toBeUndefined();
  });

  test('N-T44 ② 이미 끝났으면 지났다고 쓰고, 알림함의 보안 칸에 남으며, 틀린 사건은 거절한다', async () => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'expired@example.com', adConsent: false });
    const intake = svc.app.get(NotificationIntake);
    const e = { eventKey: randomUUID(), accountId, expiresAt: new Date(NOW_MS - 1).toISOString(), occurredAt: new Date(NOW_MS).toISOString() };
    await intake.verificationExpiring(e);
    await svc.app.get(FanNotificationWorker).processDue(new Date(daytimeKst(NOW_MS)));
    expect(mail.sent.find((m) => m.to === 'expired@example.com')!.body).toMatch(/에 지났습니다\. 다시 본인확인해야/);
    expect(messageOf('IDENTITY_VERIFICATION_EXPIRING', { verificationExpiresAt: e.expiresAt, state: 'EXPIRED' }).url).toBe('/my/settings');
    expect(notificationInboxCategoryOf('IDENTITY_VERIFICATION_EXPIRING')).toBe('SECURITY');
    expect(isSubscriptionNotice('IDENTITY_VERIFICATION_EXPIRING')).toBe(false);
    await expect(intake.verificationExpiring({ ...e, eventKey: randomUUID(), expiresAt: '내년' })).rejects.toThrow();
  });
});
