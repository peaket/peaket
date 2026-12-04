// F-06-9 RECLASS 남은 몫 갈래 B(T2)의 무대 없는 고정: Solapi 결과 보고 경로의 문자 대체(계획 docs/review/plans/F-06-9.md '2026-12-04 RECLASS 남은 몫' B-3·B-4).
// 정본 notify §4.4 '결과 조회'(Solapi SINGLE-REPORT로 실제 채널을 가른다)·§4.9.3(알림톡이 문자로 대체되면 channel은 실제 SMS, requested_channel·dedup_key 채널 자리는
// ALIMTALK)·§11 '알림톡·문자가 나간다'(notify_sms_fallback_total)와 N-T29 ⑥.
// 흐름은 실제 데모 무대와 같다: Solapi는 알림톡을 접수만 하고(동기 응답 ATA) 대체 여부는 나중의 결과 보고로 알린다(kind 흉내 tools/local/e2e/solapi-sim.mjs, 계획 Q5 [가정]).
// - 워커(진짜)가 알림톡 작업을 보내고 발송 기록을 남긴다. 대행사 경계만 짝 가짜(FakeSmsTransport implements SmsTransport)이고 동기 응답의 채널을 시험이 정한다
// - 결과 보고는 공개 웹훅 입구 POST /v1/notify-webhooks/solapi(진짜 서명 검증·사건 표·원장 반영)로 넣는다. 서명은 정본 §4.9.3 글대로 이 파일이 만든다
// - 지표는 main.ts와 같은 조립(wiring.notifySignals에 PromNotifySignals, 서비스 레지스트리에 등록)으로 관리 포트 /metrics에서 읽는다
// 받는 사람 번호 조회(purchase notice-view)는 다른 서비스 경계라 BookingNoticeReader 포트를 구현한 시험 대역을 쓴다.
import 'reflect-metadata';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  PromNotifySignals,
  ProviderEventsMetrics,
  type BookingNoticeReader,
  type BookingNoticeView,
  type FanNotifyWiring,
  type NotificationJob,
} from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';
import { OPTOUT_KEY, vapidKeys } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
/** 결과 웹훅 비밀(base64url 32바이트). 서명 키는 SHA1(비밀)의 소문자 hex다(notify §4.9.3) */
const WEBHOOK_SECRET = Buffer.alloc(32, 9).toString('base64url');
/** 정본 N-T26의 예매자 번호 +82 10-1234-5678과 그 국내 표기 */
const PHONE_E164 = '+821012345678';
const PHONE_DOMESTIC = '01012345678';

/** purchase notice-view 경계의 시험 대역(포트 구현). 확정 주문이고 알림을 보내도 된다 */
class ConfirmedNotice implements BookingNoticeReader {
  async get(): Promise<BookingNoticeView> {
    return { bookingNo: '2026122400001', status: 'CONFIRMED', noticeAllowed: true, phoneE164: PHONE_E164, eventId: '0190f3a1-7c2e-7c00-8000-0000000000c9', tierIds: ['R'] };
  }
  async getPhone(): Promise<string | null> {
    return PHONE_E164;
  }
}

/** 인테이크가 예매 확정 사건으로 만드는 꼴의 알림톡 작업(notify §4.9.1 vars 일곱 키, 문안 판 v1) */
function alimtalkJob(): NotificationJob {
  const orderId = randomUUID();
  const accountId = randomUUID();
  return {
    dedupKey: `BOOKING_CONFIRMED:${orderId}:CONFIRMED:${accountId}:ALIMTALK`,
    kind: 'BOOKING_CONFIRMED',
    targetId: orderId,
    accountId,
    channel: 'ALIMTALK',
    vars: { productionName: '겨울 콘서트', eventStartsAt: '2026-12-24T19:30:00+09:00', venueName: '피켓홀', seatSummary: 'R석 2매', amount: 308_000, bookingNoLast4: '0001', orderId },
    templateVersion: 'v1',
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: new Date(NOW),
    leaseUntil: null,
    expiresAt: new Date(NOW + 24 * 60 * 60 * 1000),
    createdAt: new Date(NOW),
  };
}

/** Solapi SINGLE-REPORT 한 행(흉내 서버 solapi-sim.mjs가 보내는 칸과 같다. to를 일부러 싣는다) */
const reportRow = (messageId: string, type: 'ATA' | 'SMS' | 'LMS', statusCode = '4000') => ({
  messageId,
  groupId: 'G4VTEST0001',
  type,
  statusCode,
  to: PHONE_DOMESTIC,
  from: '0215440000',
  country: '82',
  dateProcessed: new Date(NOW - 1_000).toISOString(),
});

/** 정본 §4.9.3 서명: t=<unix 초>,v1=HMAC-SHA256(SHA1(비밀) hex, `<t>.<원문>`) */
function solapiHeaders(raw: string): Record<string, string> {
  const t = String(Math.floor(NOW / 1000));
  const key = createHash('sha1').update(WEBHOOK_SECRET, 'utf8').digest('hex');
  const v1 = createHmac('sha256', key).update(`${t}.`).update(Buffer.from(raw, 'utf8')).digest('hex');
  return { 'content-type': 'application/json', 'x-solapi-event-name': 'SINGLE-REPORT', 'x-solapi-signature': `t=${t},v1=${v1}` };
}

async function harness() {
  const store = new MemoryFanNotifyStore();
  const sms = new FakeSmsTransport();
  const notifySignals = new PromNotifySignals({ clock: () => NOW });
  const wiring: FanNotifyWiring = {
    store,
    mail: new FakeMailTransport(),
    push: new FakePushTransport(),
    sms,
    recipients: new MemoryRecipientDirectory(),
    optOutKey: OPTOUT_KEY,
    vapid: vapidKeys(),
    bookingNotice: new ConfirmedNotice(),
    notifySignals,
    providerEvents: { sms: { secret: WEBHOOK_SECRET, now: () => NOW } },
  };
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, notify: { fanNotify: wiring } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  // main.ts와 같은 차례로 알림 지표를 서비스 레지스트리에 붙인다
  notifySignals.register(svc.metrics.registry);
  svc.app.get(ProviderEventsMetrics).register(svc.metrics.registry);
  const worker = svc.app.get(FanNotificationWorker);

  /** 알림톡 작업 하나를 넣고 워커가 보낸다. 대행사 동기 응답의 채널·메시지 ID는 시험이 정한다 */
  const sendAlimtalk = async (answer: { channel: 'ALIMTALK' | 'SMS'; providerMessageId: string }) => {
    const job = alimtalkJob();
    expect(await store.enqueue(job, new Date(NOW))).toEqual({ created: true });
    sms.results!.push(answer);
    expect(await worker.processDue(new Date(NOW))).toMatchObject({ attempted: 1, sent: 1 });
    return job;
  };
  const report = (raw: string) => svc.http.inject({ method: 'POST', url: '/v1/notify-webhooks/solapi', headers: solapiHeaders(raw), payload: raw });
  /** 관리 포트 /metrics의 notify_sms_fallback_total 합(등록돼 있지 않으면 실패: 0을 통과로 세지 않는다) */
  const fallbackTotal = async (): Promise<number> => {
    const text = String((await svc.management.inject({ method: 'GET', url: '/metrics' })).payload);
    expect(text, 'notify_sms_fallback_total이 /metrics에 없다').toMatch(/^# TYPE notify_sms_fallback(?:_total)? counter$/m);
    return [...text.matchAll(/^notify_sms_fallback_total(?:\{[^}]*\})? ([0-9.e+-]+)$/gm)].reduce((n, m) => n + Number(m[1]), 0);
  };
  const deliveryOf = (messageId: string) => store.deliveries.filter((d) => d.providerMessageId === messageId);
  return { svc, store, sendAlimtalk, report, fallbackTotal, deliveryOf };
}

describe('F-06-9 N-T29 ⑥ 결과 보고로 확정되는 문자 대체', () => {
  test('N-T29 ⑥ Solapi 결과 보고가 알림톡 배송을 문자로 확정하면 notify_sms_fallback_total을 한 번 세고 같은 보고를 다시 받거나 동기 응답에서 이미 센 대체는 다시 세지 않는다', async () => {
    const h = await harness();
    try {
      // 동기 응답은 알림톡 접수(ATA)뿐이다. 발송 기록은 ALIMTALK이고 아직 대체로 세지 않는다
      const smsJob = await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VSMS0000001' });
      const lmsJob = await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VLMS0000002' });
      expect(h.deliveryOf('M4VSMS0000001')).toMatchObject([{ dedupKey: smsJob.dedupKey, channel: 'ALIMTALK', requestedChannel: 'ALIMTALK', status: 'SENT' }]);
      expect(await h.fallbackTotal()).toBe(0);

      // 결과 보고가 문자(SMS)로 대체됐다고 알리면 200이고, 그 배송은 channel=SMS·requested_channel=ALIMTALK·DELIVERED이며 dedup_key 채널 자리는 ALIMTALK 그대로다
      const smsRaw = JSON.stringify([reportRow('M4VSMS0000001', 'SMS')]);
      const first = await h.report(smsRaw);
      expect(first.statusCode, first.payload).toBe(200);
      expect(h.deliveryOf('M4VSMS0000001')).toMatchObject([
        { dedupKey: smsJob.dedupKey, channel: 'SMS', requestedChannel: 'ALIMTALK', status: 'SENT', providerStatus: 'DELIVERED', providerResultCode: '4000' },
      ]);
      expect(smsJob.dedupKey.endsWith(':ALIMTALK')).toBe(true);
      expect(await h.fallbackTotal()).toBe(1);

      // 90바이트를 넘어 LMS로 대체된 보고도 대체 한 번이고 원장 채널은 SMS다(원장 채널에 LMS가 없다, notify §4.9.3)
      const lms = await h.report(JSON.stringify([reportRow('M4VLMS0000002', 'LMS')]));
      expect(lms.statusCode, lms.payload).toBe(200);
      expect(h.deliveryOf('M4VLMS0000002')).toMatchObject([{ dedupKey: lmsJob.dedupKey, channel: 'SMS', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED' }]);
      expect(await h.fallbackTotal()).toBe(2);

      // 같은 보고를 다시 받으면 200이고 사건 표·원장·지표가 늘지 않는다
      const events = h.store.providerEvents.length;
      const again = await h.report(smsRaw);
      expect(again.statusCode, again.payload).toBe(200);
      expect(h.store.providerEvents).toHaveLength(events);
      expect(h.deliveryOf('M4VSMS0000001')).toHaveLength(1);
      expect(await h.fallbackTotal()).toBe(2);

      // 동기 응답에서 이미 문자로 대체됐으면 워커가 그때 한 번 세고, 같은 메시지의 대체 결과 보고는 다시 세지 않는다
      const syncJob = await h.sendAlimtalk({ channel: 'SMS', providerMessageId: 'M4VSYNC000003' });
      expect(h.deliveryOf('M4VSYNC000003')).toMatchObject([{ dedupKey: syncJob.dedupKey, channel: 'SMS', requestedChannel: 'ALIMTALK' }]);
      expect(await h.fallbackTotal()).toBe(3);
      const sync = await h.report(JSON.stringify([reportRow('M4VSYNC000003', 'SMS')]));
      expect(sync.statusCode, sync.payload).toBe(200);
      expect(h.deliveryOf('M4VSYNC000003')).toMatchObject([{ channel: 'SMS', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED' }]);
      expect(await h.fallbackTotal()).toBe(3);

      // 보고에 실린 받는 번호는 사건 표에 남지 않는다(notify §4.9.3)
      expect(JSON.stringify(h.store.providerEvents)).not.toContain(PHONE_DOMESTIC);
      expect(JSON.stringify(h.store.providerEvents)).not.toContain(PHONE_E164);
    } finally {
      await h.svc.close();
    }
  }, 30_000);

  test('N-T29 ⑥ 알림톡으로 닿았다는 결과 보고(ATA 4000)는 문자 대체로 세지 않고 배송 기록 channel을 ALIMTALK로 둔다', async () => {
    const h = await harness();
    try {
      const job = await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VATA0000004' });
      const r = await h.report(JSON.stringify([reportRow('M4VATA0000004', 'ATA')]));
      expect(r.statusCode, r.payload).toBe(200);
      expect(h.deliveryOf('M4VATA0000004')).toMatchObject([{ dedupKey: job.dedupKey, channel: 'ALIMTALK', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED' }]);
      expect(await h.fallbackTotal()).toBe(0);
    } finally {
      await h.svc.close();
    }
  }, 30_000);
});
