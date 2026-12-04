// F-06-1 RECLASS 남은 몫 N-T19 ⑫~⑰: 웹 푸시가 주 채널인 거래·안전 알림의 문자 대체(작은 T1, 감독 결정 2026-12-04).
// 정본: docs/features/notify.md §8('웹 푸시를 쓸 수 없음'은 보내는 순간 살아 있는 구독이 없거나 모든 구독이 404·410으로 끝난 경우,
//       대체 발송은 같은 사건의 중복 키에 채널만 다른 새 작업이고 원래 채널의 결과가 나온 뒤에 만든다)·§4.6·§10,
//       docs/design/d5 §9.1(4190 `[피켓]` 머리, 4217 대체), 계획 docs/review/plans/F-06-1.md §12.3 ⑤·§12.5·§12.7 AC-8·§12.8.
// 가짜는 경계에만 둔다: 시계(fakeClock), 메일·푸시 전송기(외부 사업자, 제품의 짝 가짜), 문자 전송기(제품 FakeSmsTransport 또는 진짜 SolapiSmsTransport에 fetch만),
// identity 받는 사람 조회(다른 서비스 포트). 저장소는 진짜 메모리 어댑터를 상속해 진짜 어댑터(drizzle)의 saveJob 의미와 장애 주입만 더한다.
// 인테이크·워커·중복 키는 진짜다. 시간은 주입한 시계로만 흐른다(고정 대기 없음).
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  NotificationIntake,
  SolapiSmsTransport,
  subscriptionKeyOf,
  type BookingNoticeReader,
  type BookingNoticeView,
  type NotificationDeliveryRecord,
  type NotificationJob,
  type Recipient,
  type RecipientDirectory,
  type SmsTransport,
} from '../src/modules/notify/index.js';
import { NOW_MS } from './support.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

/** 웹 푸시 대체 작업의 중복 키 꼬리(계획 §3.3·§12.5: `{kind}:{targetId}:{accountId}:SMS:fallback`) */
const FALLBACK = ':SMS:fallback';
/** identity가 가입 마무리에서 받아 두는 휴대폰 번호 꼴(숫자만, openapi SignupCompletionInput.phone) */
const PHONE = '01098765432';
const HOUR = 60 * 60 * 1000;

/**
 * 시험 저장소: 진짜 메모리 어댑터(FanNotifyStore를 implements)를 그대로 쓰고 셋만 더한다.
 * ① saveJob은 진짜 어댑터(drizzle-fan-notify-store.ts의 UPDATE … WHERE dedup_key)처럼 지워진 행을 되살리지 않는다.
 * ② failFallbackEnqueue 번만큼 `:SMS:fallback` 작업 넣기를 저장소 오류로 실패시킨다(장애 주입, N-T19 ⑰). 실패하면 아무것도 쓰지 않는다(트랜잭션).
 * ③ 새로 들어간 작업을 enqueued에 남긴다(통과 감시. 넣기 결과는 진짜 어댑터가 정한다).
 */
class LedgerStore extends MemoryFanNotifyStore {
  readonly enqueued: NotificationJob[] = [];
  failFallbackEnqueue = 0;
  fallbackEnqueueAttempts = 0;

  override async enqueue(record: NotificationJob, now: Date): ReturnType<MemoryFanNotifyStore['enqueue']> {
    if (record.dedupKey.endsWith(FALLBACK)) {
      this.fallbackEnqueueAttempts += 1;
      if (this.failFallbackEnqueue > 0) {
        this.failFallbackEnqueue -= 1;
        throw new Error('Connection terminated unexpectedly');
      }
    }
    const r = await super.enqueue(record, now);
    if (r.created) this.enqueued.push(structuredClone(record));
    return r;
  }

  override async saveJob(record: NotificationJob): Promise<void> {
    if (!this.jobs.has(record.dedupKey)) return;
    await super.saveJob(record);
  }
}

/** identity BatchGetRecipients 대역(정본 identity §22: 이메일은 includeEmail, 전화번호는 includePhone일 때만) */
class PhoneDirectory implements RecipientDirectory {
  readonly rows = new Map<string, Recipient>();
  readonly calls: { ids: string[]; includeEmail: boolean; includePhone: boolean | undefined }[] = [];

  async getMany(accountIds: readonly string[], includeEmail: boolean, includePhone?: boolean): Promise<Recipient[]> {
    this.calls.push({ ids: [...accountIds], includeEmail, includePhone });
    return accountIds.map((accountId) => {
      const r = this.rows.get(accountId);
      if (!r) return { accountId, status: 'NOT_FOUND', verified: false, locale: 'ko', ...(includeEmail ? { email: null } : {}), ...(includePhone ? { phone: null } : {}) };
      return {
        accountId,
        status: r.status,
        verified: r.verified,
        locale: r.locale,
        ...(includeEmail ? { email: r.email ?? null } : {}),
        ...(includePhone ? { phone: r.phone ?? null } : {}),
      };
    });
  }
}

/** purchase-svc notice-view 대역(다른 서비스 포트). 예매 확정 웹 푸시를 보내도 되는 주문이다 */
class AllowedNotice implements BookingNoticeReader {
  async get(): Promise<BookingNoticeView> {
    return { bookingNo: '2026110500001', status: 'CONFIRMED', noticeAllowed: true, phoneE164: null, eventId: randomUUID(), tierIds: ['R'] };
  }
}

function harness(o: { sms?: SmsTransport; noticeReader?: BookingNoticeReader } = {}) {
  const clock = fakeClock({ now: NOW_MS });
  const store = new LedgerStore();
  const mail = new FakeMailTransport();
  const push = new FakePushTransport();
  const fakeSms = new FakeSmsTransport();
  const recipients = new PhoneDirectory();
  const logs: string[] = [];
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY });
  // 워커가 웹 푸시 결과로 문자 대체를 만드는 자리(계획 §12.5 FanNotificationWorkerDeps.smsFallback). notify.module처럼 진짜 인테이크를 넘긴다
  const worker = new FanNotificationWorker({
    store,
    mail,
    push,
    sms: o.sms ?? fakeSms,
    recipients,
    clock,
    optOutKey: OPTOUT_KEY,
    vapid: vapidKeys(),
    smsFallback: intake,
    ...(o.noticeReader ? { noticeReader: o.noticeReader } : {}),
    log: (line: Record<string, unknown>) => logs.push(JSON.stringify(line)),
  });
  return { clock, store, mail, push, fakeSms, recipients, intake, worker, logs };
}
type Harness = ReturnType<typeof harness>;

function account(t: Harness, phone: string | null = PHONE): { accountId: string; email: string } {
  const accountId = randomUUID();
  const email = `fan-${accountId.slice(0, 8)}@example.test`;
  t.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: false, locale: 'ko', email, phone });
  return { accountId, email };
}

/** 그 계정의 살아 있는 웹 푸시 구독 하나(등록 API가 쓰는 모양: 주소 SHA-256 키, 허용 호스트) */
function subscribe(t: Harness, accountId: string, boundAtMs = NOW_MS): { id: string; endpointHash: string } {
  const key = pushKeyPair();
  const id = randomUUID();
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
  const endpointHash = subscriptionKeyOf(endpoint);
  t.store.push.set(id, { id, accountId, endpoint, endpointHash, service: 'FCM', p256dh: key.p256dh, auth: key.auth, expiresAt: null, boundAt: new Date(boundAtMs), createdAt: new Date(boundAtMs) });
  return { id, endpointHash };
}

/** 시계를 그 시각으로 옮기고 워커 한 바퀴 */
async function tick(t: Harness, atMs: number) {
  if (atMs > t.clock.now()) t.clock.advance(atMs - t.clock.now());
  return t.worker.processDue(new Date(t.clock.now()));
}

/** 남은 작업이 없어질 때까지 가장 이른 다음 시각(다음 시도·임대 끝)으로 옮겨 가며 돈다. 바퀴 수는 한도가 있다 */
async function drain(t: Harness, maxRounds = 30): Promise<void> {
  for (let i = 0; i < maxRounds && t.store.jobs.size > 0; i += 1) {
    const due = Math.min(...[...t.store.jobs.values()].map((j) => Math.max(j.nextAttemptAt.getTime(), j.leaseUntil ? j.leaseUntil.getTime() + 1 : 0)));
    await tick(t, Math.max(due, t.clock.now()));
  }
  expect([...t.store.jobs.keys()], '바퀴 한도 안에 끝나지 않은 작업').toEqual([]);
}

const fallbackJobs = (t: Harness) => t.store.enqueued.filter((j) => j.dedupKey.endsWith(FALLBACK));
const sentSms = (t: Harness) => t.fakeSms.sent ?? [];
const deliveryOf = (t: Harness, dedupKey: string): NotificationDeliveryRecord | undefined => t.store.deliveries.find((d) => d.dedupKey === dedupKey);
/** 같은 사건의 문자 본문: `[피켓] ` + 제목 + 줄바꿈 + 본문(d5 4190). 제목·본문은 같은 사건으로 간 메일의 것과 같다 */
const smsTextOf = (mail: { subject: string; body: string }) => `[피켓] ${mail.subject}\n${mail.body}`;

describe('N-T19 웹 푸시 주 채널 알림의 문자 대체(F-06-1 RECLASS 남은 몫, 계획 §12.5)', () => {
  test('N-T19 ⑫ 로그인 수단 연결 알림의 웹 푸시가 모든 구독 410으로 FAILED가 되면 원래 vars를 실은 문자 대체 작업이 하나 생기고 워커가 [피켓] 본문으로 한 번 보낸다', async () => {
    const t = harness();
    const { accountId, email } = account(t);
    const sub = subscribe(t, accountId);
    t.push.responses.push(410);
    const eventKey = randomUUID();
    expect(await t.intake.loginMethodChanged({ eventKey, accountId, change: 'LINKED', provider: 'kakao' })).toEqual({ created: 2, duplicate: 0 });

    await drain(t);

    // 웹 푸시는 그 구독에 한 번 가서 410이었고(구독 지움) 기록은 FAILED다
    expect(t.push.sent.map((p) => p.subscriptionKey)).toEqual([sub.endpointHash]);
    expect(t.store.push.size).toBe(0);
    expect(deliveryOf(t, `LOGIN_METHOD_LINKED:${eventKey}:${accountId}:WEB_PUSH`)).toMatchObject({ channel: 'WEB_PUSH', status: 'FAILED' });
    // 대체 작업 하나: 같은 사건의 중복 키에 채널만 SMS, 원래 웹 푸시 작업의 vars 그대로
    const key = `LOGIN_METHOD_LINKED:${eventKey}:${accountId}${FALLBACK}`;
    expect(fallbackJobs(t)).toHaveLength(1);
    expect(fallbackJobs(t)[0]).toMatchObject({ dedupKey: key, kind: 'LOGIN_METHOD_LINKED', targetId: eventKey, accountId, channel: 'SMS', vars: { provider: 'kakao' } });
    // 문자는 한 번, 그 계정 번호로, 같은 사건 메일과 같은 제목·본문에 [피켓] 머리. 알림톡 종류는 넘기지 않는다(문자로 나간다)
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]!.to).toBe(email);
    expect(sentSms(t)).toEqual([{ to: PHONE, body: smsTextOf(t.mail.sent[0]!), messageKey: key }]);
    expect(deliveryOf(t, key)).toMatchObject({ kind: 'LOGIN_METHOD_LINKED', accountId, targetId: eventKey, channel: 'SMS', requestedChannel: 'SMS', status: 'SENT' });
    // 번호는 문자를 보낼 때 includeEmail=false·includePhone=true로만 묻는다
    expect(t.recipients.calls.filter((c) => c.includePhone === true)).toEqual([{ ids: [accountId], includeEmail: false, includePhone: true }]);
    // 작업·기록·로그에 주소·번호가 없다(data-classification '알림 발송 작업·기록')
    for (const text of [JSON.stringify(t.store.enqueued), JSON.stringify(t.store.deliveries), t.logs.join('\n')]) {
      expect(text).not.toContain(email);
      expect(text).not.toContain(PHONE);
    }

    // 한 시간 뒤 다시 돌아도 더 보내지 않는다
    expect(await tick(t, t.clock.now() + HOUR)).toMatchObject({ attempted: 0 });
    expect(sentSms(t)).toHaveLength(1);
  });

  test('N-T19 ⑬ 웹 푸시가 재시도를 다 써 DEAD가 되거나 쓸모 기한을 넘겨 EXPIRED가 되어도 문자 대체가 하나 생기고 같은 결과를 다시 처리해도 둘째 작업은 없다', async () => {
    // DEAD: 503이 끝까지 이어진다. 첫 503은 재시도로 남고, 그때는 결과가 나오지 않았으므로 대체를 만들지 않는다(정본 §8)
    const t = harness();
    const { accountId } = account(t);
    subscribe(t, accountId);
    for (let i = 0; i < 20; i += 1) t.push.responses.push(503);
    const eventKey = randomUUID();
    await t.intake.loginMethodChanged({ eventKey, accountId, change: 'UNLINKED', provider: 'naver' });
    const pushKey = `LOGIN_METHOD_UNLINKED:${eventKey}:${accountId}:WEB_PUSH`;

    await tick(t, NOW_MS);
    expect(t.store.jobs.get(pushKey)).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(fallbackJobs(t)).toEqual([]);
    expect(sentSms(t)).toEqual([]);

    await drain(t);
    expect(t.push.sent.length).toBeGreaterThan(1);
    expect(deliveryOf(t, pushKey)).toMatchObject({ channel: 'WEB_PUSH', status: 'DEAD' });
    const key = `LOGIN_METHOD_UNLINKED:${eventKey}:${accountId}${FALLBACK}`;
    expect(fallbackJobs(t).map((j) => [j.dedupKey, j.vars])).toEqual([[key, { provider: 'naver' }]]);
    expect(sentSms(t)).toEqual([{ to: PHONE, body: smsTextOf(t.mail.sent[0]!), messageKey: key }]);

    // 같은 결과를 다시 처리해도(같은 대체 요청이 또 와도) 중복 키가 둘째 작업을 막는다
    expect(await t.intake.smsFallback({ kind: 'LOGIN_METHOD_UNLINKED', targetId: eventKey, accountId, vars: { provider: 'naver' } })).toBe('duplicate');
    await drain(t);
    expect(fallbackJobs(t)).toHaveLength(1);
    expect(sentSms(t)).toHaveLength(1);

    // EXPIRED: 병합 통지 웹 푸시가 503 뒤 다음 시도가 쓸모 기한(30초)을 넘는다
    const e = harness();
    const merged = account(e);
    subscribe(e, merged.accountId);
    e.push.responses.push(503);
    const targetId = randomUUID();
    await e.intake.notice({ kind: 'ACCOUNT_MERGED', targetId, accountId: merged.accountId, channel: 'EMAIL', vars: {} });
    await e.intake.notice({ kind: 'ACCOUNT_MERGED', targetId, accountId: merged.accountId, channel: 'WEB_PUSH', vars: {}, expiresAt: new Date(NOW_MS + 30_000) });
    await drain(e);
    expect(deliveryOf(e, `ACCOUNT_MERGED:${targetId}:${merged.accountId}:WEB_PUSH`)).toMatchObject({ status: 'EXPIRED' });
    const mergedKey = `ACCOUNT_MERGED:${targetId}:${merged.accountId}${FALLBACK}`;
    expect(fallbackJobs(e).map((j) => j.dedupKey)).toEqual([mergedKey]);
    expect(sentSms(e)).toEqual([{ to: PHONE, body: smsTextOf(e.mail.sent[0]!), messageKey: mergedKey }]);
  });

  test('N-T19 ⑭ 보내는 순간 살아 있는 구독이 없으면 웹 푸시를 쓸 수 없는 것으로 보고 문자 대체가 하나 생긴다', async () => {
    const t = harness();
    const { accountId } = account(t);
    const eventKey = randomUUID();
    await t.intake.loginMethodChanged({ eventKey, accountId, change: 'LINKED', provider: 'google' });

    await drain(t);

    expect(t.push.sent).toEqual([]);
    const key = `LOGIN_METHOD_LINKED:${eventKey}:${accountId}${FALLBACK}`;
    expect(fallbackJobs(t).map((j) => [j.dedupKey, j.channel, j.vars])).toEqual([[key, 'SMS', { provider: 'google' }]]);
    expect(sentSms(t)).toEqual([{ to: PHONE, body: smsTextOf(t.mail.sent[0]!), messageKey: key }]);
    expect(deliveryOf(t, key)).toMatchObject({ channel: 'SMS', status: 'SENT' });
  });

  test('N-T19 ⑮ 구독 하나라도 보내졌거나 웹 푸시 주 채널이 아닌 알림(신청 알림·흡수 계정 통지·예매 확정)의 웹 푸시가 실패하면 문자 대체를 만들지 않는다', async () => {
    // 구독 둘 가운데 하나만 410이고 하나는 보내졌다. 같은 사건의 이메일이 400으로 DEAD여도 대체는 웹 푸시 결과로만 정한다
    const partly = harness();
    const a = account(partly);
    subscribe(partly, a.accountId, NOW_MS - 2_000);
    subscribe(partly, a.accountId, NOW_MS - 1_000);
    partly.push.responses.push(410, 201);
    partly.mail.fail.push(new MailTransportError('PERMANENT', 'http-400', 400));
    const eventKey = randomUUID();
    await partly.intake.loginMethodChanged({ eventKey, accountId: a.accountId, change: 'LINKED', provider: 'kakao' });
    await drain(partly);
    expect(deliveryOf(partly, `LOGIN_METHOD_LINKED:${eventKey}:${a.accountId}:WEB_PUSH`)).toMatchObject({ status: 'SENT' });
    expect(deliveryOf(partly, `LOGIN_METHOD_LINKED:${eventKey}:${a.accountId}:EMAIL`)).toMatchObject({ status: 'DEAD' });

    // 신청 알림(취소표): 웹 푸시가 410으로 FAILED
    const alert = harness();
    const b = account(alert);
    const eventId = randomUUID();
    const now = new Date(NOW_MS);
    await alert.store.insertSubscription({ id: randomUUID(), accountId: b.accountId, eventId, kind: 'CANCELLATION', nightPush: true, sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: now, updatedAt: now });
    subscribe(alert, b.accountId);
    alert.push.responses.push(410);
    await alert.intake.notice({ kind: 'CANCELLATION_ALERT', targetId: eventId, accountId: b.accountId, channel: 'WEB_PUSH', vars: { title: '취소표가 나왔습니다', body: '좌석이 돌아왔습니다.', url: '/events/x' } });
    await drain(alert);
    expect(deliveryOf(alert, `CANCELLATION_ALERT:${eventId}:${b.accountId}:WEB_PUSH`)).toMatchObject({ status: 'FAILED' });

    // 흡수 계정 통지: 주소가 프로세스에 없어 FAILED(재시도·재조회 없음)
    const absorbed = harness();
    const c = account(absorbed);
    const mergeId = randomUUID();
    await absorbed.intake.accountMergedAbsorbed({ mergeId, absorbedAccountId: c.accountId, absorbedEmail: c.email });
    await drain(absorbed);
    expect(deliveryOf(absorbed, `ACCOUNT_MERGED_ABSORBED:${mergeId}:${c.accountId}:EMAIL`)).toMatchObject({ status: 'FAILED' });

    // 예매 확정: 구독마다의 웹 푸시가 410으로 FAILED(예매 확정의 문자는 알림톡 대체 몫이고 웹 푸시 대체가 아니다)
    const booking = harness({ noticeReader: new AllowedNotice() });
    const d = account(booking);
    const bookingSub = subscribe(booking, d.accountId);
    booking.push.responses.push(410);
    const orderId = randomUUID();
    const bookingKey = `BOOKING_CONFIRMED:${orderId}:CONFIRMED:${d.accountId}:WEB_PUSH:${bookingSub.endpointHash}`;
    await booking.store.enqueue(
      {
        dedupKey: bookingKey,
        kind: 'BOOKING_CONFIRMED',
        targetId: orderId,
        accountId: d.accountId,
        channel: 'WEB_PUSH',
        vars: { productionName: '겨울 콘서트', eventStartsAt: '2026-12-24T19:30:00+09:00', venueName: '피켓홀', seatSummary: 'R석 1매', amount: 110_000, bookingNoLast4: '0001', orderId },
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(NOW_MS),
        leaseUntil: null,
        expiresAt: new Date(NOW_MS + 24 * HOUR),
        createdAt: new Date(NOW_MS),
      },
      new Date(NOW_MS),
    );
    await drain(booking);
    expect(deliveryOf(booking, bookingKey)).toMatchObject({ status: 'FAILED' });

    // 웹 푸시가 주 채널이 아닌 거래 알림(문의 답변)은 구독이 없어도 대체하지 않는다
    const inquiry = harness();
    const e = account(inquiry);
    await inquiry.intake.inquiryReplied({ inquiryId: randomUUID(), accountId: e.accountId, number: 'Q-2611-0001', replyKind: 'ANSWER', requestId: randomUUID() });
    await drain(inquiry);
    expect(inquiry.mail.sent).toHaveLength(1);

    for (const t of [partly, alert, absorbed, booking, inquiry]) {
      expect(fallbackJobs(t)).toEqual([]);
      expect(sentSms(t)).toEqual([]);
      expect(t.store.enqueued.filter((j) => j.channel === 'SMS')).toEqual([]);
    }
  });

  test('N-T19 ⑯ 알림톡이 켜진 Solapi 전송기에서도 웹 푸시 대체 문자는 kakaoOptions 없이 문자로 나가고 template-missing으로 죽지 않는다', async () => {
    // 실제 SolapiSmsTransport에 fetch만 바꿔 끼운다. 알림톡 템플릿은 예매 확정 하나뿐이다(로그인 수단 알림의 템플릿은 없다)
    const requests: { url: string; body: { messages: Record<string, unknown>[] } }[] = [];
    const solapi = new SolapiSmsTransport({
      apiKey: 'nt19-16-api-key',
      apiSecret: 'nt19-16-api-secret',
      senderNumber: '0215440000',
      alimtalk: { pfId: 'pf-nt19-16', templates: { 'BOOKING_CONFIRMED:ko:v1': 'tpl-booking-v1' } },
      fetch: async (url, init) => {
        const body = JSON.parse(init.body) as { messages: Record<string, unknown>[] };
        requests.push({ url, body });
        // 흉내 응답: 알림톡이면 ATA, 아니면 이 본문(90바이트 넘음)은 LMS로 접수한다(F-06-9 계획 B-2의 흉내 규약과 같다)
        const type = body.messages[0]?.kakaoOptions ? 'ATA' : 'LMS';
        return { status: 200, text: async () => JSON.stringify({ messageList: [{ messageId: `m-${requests.length}`, statusCode: '2000', type }] }) };
      },
    });
    const t = harness({ sms: solapi });
    const { accountId } = account(t);
    subscribe(t, accountId);
    t.push.responses.push(410);
    const eventKey = randomUUID();
    await t.intake.loginMethodChanged({ eventKey, accountId, change: 'LINKED', provider: 'kakao' });

    await drain(t);

    const key = `LOGIN_METHOD_LINKED:${eventKey}:${accountId}${FALLBACK}`;
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body.messages).toEqual([{ to: PHONE, from: '0215440000', text: smsTextOf(t.mail.sent[0]!), country: '82' }]);
    expect(deliveryOf(t, key)).toMatchObject({ channel: 'SMS', status: 'SENT', providerMessageId: 'm-1' });
    expect(t.store.deliveries.filter((d) => d.status === 'DEAD')).toEqual([]);
  });

  test('N-T19 ⑰ 대체 작업을 쓰다 저장소가 실패해도 웹 푸시 결과가 대체를 잃지 않고 다음 바퀴에 한 번 생긴다', async () => {
    const t = harness();
    t.store.failFallbackEnqueue = 1;
    const { accountId } = account(t);
    subscribe(t, accountId);
    t.push.responses.push(410);
    const eventKey = randomUUID();
    await t.intake.loginMethodChanged({ eventKey, accountId, change: 'LINKED', provider: 'naver' });

    await drain(t);

    // 첫 넣기는 저장소 오류였고, 뒤 바퀴에서 한 번 생겨 한 번 나갔다. 410 구독은 지워져 웹 푸시를 다시 보내지 않았다
    expect(t.store.fallbackEnqueueAttempts).toBeGreaterThanOrEqual(2);
    const key = `LOGIN_METHOD_LINKED:${eventKey}:${accountId}${FALLBACK}`;
    expect(fallbackJobs(t).map((j) => [j.dedupKey, j.vars])).toEqual([[key, { provider: 'naver' }]]);
    expect(sentSms(t)).toEqual([{ to: PHONE, body: smsTextOf(t.mail.sent[0]!), messageKey: key }]);
    expect(t.push.sent).toHaveLength(1);
  });
});
