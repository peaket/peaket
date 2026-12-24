// F-06-6 GAT-250 D1~D4: 광고 밤 금지·문안 필수 값·문자/알림톡 광고 금지 경계.
// 광고 수신 동의 자체는 F-06-9 몫이고, 이 시험은 발송 경계만 본다.
// 정본: docs/features/notify.md §7.2·§7.3·§8, docs/design/d5 §9.1.1, docs/review/plans/F-06-6.md §3.8.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { ALIMTALK_ALLOWED_KINDS, NOTIFY_SUPPRESSED_METRIC, SMS_ALLOWED_KINDS, adMessageOf, adOptOutTokenFor, isAdSendAllowed, optOutTokenFor } from '../src/modules/notify/domain/fan-notify.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationIntake,
  SubscriptionOptOuts,
} from '../src/modules/notify/index.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

const at = (iso: string): number => Date.parse(iso);
const EVENING = at('2026-11-28T20:59:59+09:00');
const NIGHT = at('2026-11-28T21:00:00+09:00');
const LATE_NIGHT = at('2026-11-29T07:59:59+09:00');
const MORNING = at('2026-11-29T08:00:00+09:00');

const adVars = () => ({
  title: '(광고) 겨울 콘서트',
  body: '새로 열린 회차를 확인해 보세요.',
  url: '/productions/01900000-0000-7000-8000-0000000000f1',
  sender: '피켓',
  contactEmail: 'help@peaket.example',
  contactPhone: '02-0000-0000',
  contactAddress: '서울특별시 시험구 시험로 1',
  unsubscribeUrl: 'https://peaket.example/settings/notifications',
});

const setup = (nowMs: number) => {
  const clock = fakeClock({ now: nowMs });
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const push = new FakePushTransport();
  const recipients = new MemoryRecipientDirectory();
  const suppressed: string[] = [];
  const accountId = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com', phone: '01099998888', adConsent: true });
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY });
  const worker = new FanNotificationWorker({
    store,
    mail,
    push,
    recipients,
    clock,
    optOutKey: OPTOUT_KEY,
    vapid: vapidKeys(),
    signals: { suppressed: (reason) => suppressed.push(reason) },
  });
  return { clock, store, mail, push, recipients, accountId, intake, worker, suppressed };
};

describe('GAT-250 D 광고 발송 경계', () => {
  test('GAT-250 D1 광고는 20:59:59에 실제로 나가고 21:00:00·07:59:59에는 막으며 08:00에 다시 허용한다', async () => {
    expect(isAdSendAllowed('AD', EVENING)).toBe(true);
    expect(isAdSendAllowed('AD', NIGHT)).toBe(false);
    expect(isAdSendAllowed('AD', LATE_NIGHT)).toBe(false);
    expect(isAdSendAllowed('AD', MORNING)).toBe(true);
    expect(isAdSendAllowed('REFUNDED', NIGHT)).toBe(true);

    const t = setup(EVENING);
    await t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'EMAIL', vars: adVars() });
    const r = await t.worker.processDue(new Date(EVENING));
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]!.to).toBe('fan@example.com');
    expect(r).toMatchObject({ attempted: 1, sent: 1, suppressed: 0 });
    expect(t.suppressed).toEqual([]);
  });

  // 정보통신망법 §50④, 시행령 별표 6(2026-12-24 자체 법률 평가): 검사만 하고 보내는 글에는 싣지 않던 결함
  test('GAT-250 D1-2 보낸 광고 이메일에 전송자의 명칭·전자우편주소·전화번호·주소와 한글·영문 수신 거부 안내가 실제로 있다', async () => {
    const t = setup(EVENING);
    await t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'EMAIL', vars: adVars() });
    await t.worker.processDue(new Date(EVENING));
    const mail = t.mail.sent[0]!;
    expect(mail.subject).toBe('(광고) 겨울 콘서트');
    for (const text of ['보내는 곳: 피켓', 'help@peaket.example', '02-0000-0000', '서울특별시 시험구 시험로 1']) expect(mail.body).toContain(text);
    expect(mail.body).toMatch(/수신을 거부할 수 있습니다\. https:\/\/peaket\.example\/settings\/notifications/);
    expect(mail.body).toMatch(/unsubscribe here: https:\/\/peaket\.example\/settings\/notifications/);
  });

  test('GAT-250 D1-3 광고 웹 푸시 문안은 앞에 명칭·전화번호를, 끝에 비용 없는 수신 거부 방법을 둔다', () => {
    const msg = adMessageOf('WEB_PUSH', adVars());
    expect(msg.title.startsWith('(광고)')).toBe(true);
    expect(msg.body.split('\n')[0]).toBe('피켓 02-0000-0000');
    expect(msg.body.split('\n').at(-1)).toBe('아래 [무료 수신 거부]를 누르면 바로 거부됩니다');
  });

  // 안내서 제8차 p.54·문답 04-04: 로그인 없는 거부 버튼, 동의한 계정에 반영
  test('GAT-250 D1-4 광고 웹 푸시는 버튼이 보이는 서비스에만 나가고 이메일에는 한 번 누름 수신 거부 머리가 있다', async () => {
    const t = setup(EVENING);
    const { p256dh, auth } = pushKeyPair();
    const keys = { p256dh, auth };
    for (const [id, service] of [['c', 'FCM'], ['f', 'MOZILLA'], ['a', 'APPLE'], ['w', 'WNS']] as const) {
      t.store.push.set(id, { id, accountId: t.accountId, endpoint: `https://${service.toLowerCase()}.example/${id}`, endpointHash: id.repeat(43), service, ...keys, expiresAt: null, boundAt: new Date(EVENING), createdAt: new Date(EVENING) });
    }
    await t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'WEB_PUSH', vars: adVars() });
    await t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'EMAIL', vars: adVars() });
    await t.worker.processDue(new Date(EVENING));
    expect(t.push.sent.map((p) => p.service).sort()).toEqual(['FCM', 'WNS']);
    const token = adOptOutTokenFor(t.accountId, OPTOUT_KEY);
    expect(token.length).toBeLessThanOrEqual(64);
    expect(t.mail.sent[0]!.headers).toMatchObject({ 'list-unsubscribe': `<https://api.peaket.example/v1/subscription-opt-outs/${token}>`, 'list-unsubscribe-post': 'List-Unsubscribe=One-Click' });
  });

  test('GAT-250 D1-5 수신 동의가 없거나 철회했으면 광고를 보내지 않고, 조회가 실패하면 보내지 않고 미룬다', async () => {
    for (const adConsent of [false, undefined]) {
      const t = setup(EVENING);
      t.recipients.rows.set(t.accountId, { ...t.recipients.rows.get(t.accountId)!, adConsent });
      await t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'EMAIL', vars: adVars() });
      expect(await t.worker.processDue(new Date(EVENING))).toMatchObject({ sent: 0, suppressed: 1 });
      expect(t.mail.sent).toHaveLength(0);
      expect(t.suppressed).toEqual(['no_ad_consent']);
    }
    const down = setup(EVENING);
    await down.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: down.accountId, channel: 'EMAIL', vars: adVars() });
    down.recipients.getMany = async () => {
      throw new Error('identity 응답 없음');
    };
    await down.worker.processDue(new Date(EVENING));
    expect(down.mail.sent).toHaveLength(0);
    expect(down.store.jobs.size).toBe(1);
  });

  test('GAT-250 D1-6 광고 수신 거부 토큰은 그 계정의 동의만 지우고, 반영하지 못하면 실패로 끝나며, 신청 토큰과 섞이지 않는다', async () => {
    const t = setup(EVENING);
    const withdrawn: string[] = [];
    const body = { 'List-Unsubscribe': 'One-Click' };
    const optOuts = new SubscriptionOptOuts({ store: t.store, optOutKey: OPTOUT_KEY, adConsents: { withdraw: async (id) => void withdrawn.push(id) } });
    await optOuts.redeem(adOptOutTokenFor(t.accountId, OPTOUT_KEY), body);
    expect(withdrawn).toEqual([t.accountId]);
    await optOuts.redeem(optOutTokenFor(t.accountId, OPTOUT_KEY), body);
    const forged = Buffer.from(adOptOutTokenFor(t.accountId, OPTOUT_KEY), 'base64url');
    forged[5]! ^= 1;
    await optOuts.redeem(forged.toString('base64url'), body);
    expect(withdrawn).toEqual([t.accountId]);
    const broken = new SubscriptionOptOuts({ store: t.store, optOutKey: OPTOUT_KEY, adConsents: { withdraw: async () => { throw new Error('down'); } } });
    await expect(broken.redeem(adOptOutTokenFor(t.accountId, OPTOUT_KEY), body)).rejects.toThrow('down');
  });

  test('GAT-250 D2 21:00 KST의 광고 이메일은 보내지 않고 작업을 지우며 quiet_ad·night 지표를 센다', async () => {
    const ad = setup(NIGHT);
    await ad.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: ad.accountId, channel: 'EMAIL', vars: adVars() });
    const r = await ad.worker.processDue(new Date(NIGHT));
    expect(ad.mail.sent).toHaveLength(0);
    expect(ad.store.jobs.size).toBe(0);
    expect(r).toMatchObject({ attempted: 1, sent: 0, suppressed: 1 });
    expect(ad.suppressed).toEqual(['quiet_ad']);
    expect(NOTIFY_SUPPRESSED_METRIC).toBe('notify_suppressed_total');

    const push = setup(NIGHT);
    const eventId = randomUUID();
    push.store.subscriptions.set(`${push.accountId}:${eventId}:CANCELLATION`, {
      id: 's-night',
      accountId: push.accountId,
      eventId,
      kind: 'CANCELLATION',
      nightPush: false,
      sentCount: 0,
      status: 'ACTIVE',
      endReason: null,
      createdAt: new Date(NIGHT),
      updatedAt: new Date(NIGHT),
    });
    await push.intake.notice({
      kind: 'CANCELLATION_ALERT',
      targetId: eventId,
      accountId: push.accountId,
      channel: 'WEB_PUSH',
      vars: { title: '취소표가 나왔습니다', body: '지금 확인해 보세요.', url: '/events/x' },
    });
    const pr = await push.worker.processDue(new Date(NIGHT));
    expect(push.push.sent).toHaveLength(0);
    expect(pr).toMatchObject({ suppressed: 1 });
    expect(push.suppressed).toEqual(['night']);
  });

  test('GAT-250 D3 광고 문안에 전송자·연락처·https 수신 거부가 없거나 제목이 (광고)로 시작하지 않으면 작업을 만들지 않는다', async () => {
    for (const key of ['sender', 'contactEmail', 'contactPhone', 'contactAddress', 'unsubscribeUrl'] as const) {
      const t = setup(EVENING);
      const vars: Record<string, string> = { ...adVars() };
      delete vars[key];
      await expect(t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'EMAIL', vars })).rejects.toMatchObject({
        name: 'FanNotifyProblem',
        code: 'INVALID',
      });
      expect(t.store.jobs.size).toBe(0);
    }
    for (const vars of [{ ...adVars(), unsubscribeUrl: 'http://peaket.example/settings/notifications' }, { ...adVars(), title: '겨울 콘서트' }, { ...adVars(), title: '겨울 콘서트 (광고)' }, { ...adVars(), contactPhone: '고객센터' }, { ...adVars(), contactEmail: '고객센터' }]) {
      const t = setup(EVENING);
      await expect(t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel: 'EMAIL', vars })).rejects.toMatchObject({
        name: 'FanNotifyProblem',
        code: 'INVALID',
      });
      expect(t.store.jobs.size).toBe(0);
    }
  });

  test('GAT-250 D4 광고는 문자·알림톡으로 만들 수 없다', async () => {
    expect(SMS_ALLOWED_KINDS.has('AD')).toBe(false);
    expect(ALIMTALK_ALLOWED_KINDS.has('AD')).toBe(false);
    for (const channel of ['SMS', 'ALIMTALK'] as const) {
      const t = setup(EVENING);
      await expect(t.intake.notice({ kind: 'AD', targetId: randomUUID(), accountId: t.accountId, channel, vars: adVars() })).rejects.toMatchObject({
        name: 'FanNotifyProblem',
        code: 'INVALID',
      });
      expect(t.store.jobs.size).toBe(0);
    }
  });
});
