// F-06-9 RECLASS 남은 몫 갈래 B(T2)의 무대 없는 고정: Solapi 결과 보고 경로의 문자 대체(계획 docs/review/plans/F-06-9.md '2026-12-04 RECLASS 남은 몫' B-3·B-4).
// 정본 notify §4.4 '결과 조회'(Solapi SINGLE-REPORT로 실제 채널을 가른다)·§4.9.3(알림톡이 문자로 대체되면 channel은 실제로 나간 채널(SMS·LMS), requested_channel·dedup_key 채널 자리는
// ALIMTALK)·§11 '알림톡·문자가 나간다'(notify_sms_fallback_total)와 N-T29 ⑥.
// 흐름은 실제 데모 무대와 같다: Solapi는 알림톡을 접수만 하고(동기 응답 ATA) 대체 여부는 나중의 결과 보고로 알린다(kind 흉내 tools/local/e2e/solapi-sim.mjs, 계획 Q5 [가정]:
// 실제 Solapi의 대체 확정 보고 모양은 T4에서 확인한다. 흉내와 웹훅 코드가 같은 가정에서 나왔다).
// - ⑥-a~e: 워커(진짜)가 알림톡 작업을 보내고 발송 기록을 남긴다. 대행사 경계만 짝 가짜(FakeSmsTransport implements SmsTransport)이고 동기 응답의 채널을 시험이 정한다.
//   결과 보고는 공개 웹훅 입구 POST /v1/notify-webhooks/solapi(진짜 서명 검증·사건 표·원장 반영)로 넣는다. 서명은 정본 §4.9.3 글대로 이 파일이 만든다
// - ⑥-f(시험 리뷰 RV-B-01): 무대의 덧씌우기와 같은 환경 값으로 조립한 실제 SolapiSmsTransport가 Solapi 흉내(Node 표준만, 루프백 포트)에 보내고,
//   흉내가 서명한 결과 보고를 같은 프로세스의 공개 웹훅 입구로 잇는다. 흉내↔실제 전송기·웹훅이 kind 무대 없이 맞물리는지 고정한다
// - 지표는 main.ts와 같은 조립(wiring.notifySignals에 PromNotifySignals, 서비스 레지스트리에 등록)으로 관리 포트 /metrics에서 읽는다
// 받는 사람 번호 조회(purchase notice-view)는 다른 서비스 경계라 BookingNoticeReader 포트를 구현한 시험 대역을 쓴다.
import 'reflect-metadata';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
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
/** 저장 값 규약(notify §4.9.3): core에는 SHA1(원래 비밀) hex를 준다. Solapi 쪽 서명 흉내만 원래 비밀에서 같은 키를 만든다 */
const WEBHOOK_SIGNING_KEY = createHash('sha1').update(WEBHOOK_SECRET, 'utf8').digest('hex');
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
  const v1 = createHmac('sha256', WEBHOOK_SIGNING_KEY).update(`${t}.`).update(Buffer.from(raw, 'utf8')).digest('hex');
  return { 'content-type': 'application/json', 'x-solapi-event-name': 'SINGLE-REPORT', 'x-solapi-signature': `t=${t},v1=${v1}` };
}

/** 문자 본문 바이트(ASCII 1, 그 밖 2). 90바이트를 넘으면 LMS다(notify §4.8) */
const textBytes = (text: string): number => [...text].reduce((n, ch) => n + ((ch.codePointAt(0) ?? 0) <= 0x7f ? 1 : 2), 0);

/**
 * core-svc(메모리)와 알림 지표. o.env를 주면 notify 모듈이 그 환경 값으로 문자 전송기·결과 웹훅을 조립하고(무대 덧씌우기와 같은 길),
 * 주지 않으면 짝 가짜 문자 전송기와 시험 서명 비밀로 조립한다.
 */
async function harness(o: { env?: Record<string, string> } = {}) {
  const store = new MemoryFanNotifyStore();
  const sms = new FakeSmsTransport();
  const notifySignals = new PromNotifySignals({ clock: () => NOW });
  const wiring: FanNotifyWiring = {
    store,
    mail: new FakeMailTransport(),
    push: new FakePushTransport(),
    recipients: new MemoryRecipientDirectory(),
    optOutKey: OPTOUT_KEY,
    vapid: vapidKeys(),
    bookingNotice: new ConfirmedNotice(),
    notifySignals,
    ...(o.env ? {} : { sms, providerEvents: { sms: { secret: WEBHOOK_SIGNING_KEY, now: () => NOW } } }),
  };
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, notify: { fanNotify: wiring, ...(o.env ? { env: o.env } : {}) } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  // main.ts와 같은 차례로 알림 지표를 서비스 레지스트리에 붙인다
  notifySignals.register(svc.metrics.registry);
  svc.app.get(ProviderEventsMetrics).register(svc.metrics.registry);
  const worker = svc.app.get(FanNotificationWorker);

  /** 알림톡 작업 하나를 넣고 워커가 보낸다. answer가 있으면 짝 가짜 전송기의 동기 응답(채널·메시지 ID)을 시험이 정한다 */
  const sendAlimtalk = async (answer?: { channel: 'ALIMTALK' | 'SMS'; providerMessageId: string }) => {
    const job = alimtalkJob();
    expect(await store.enqueue(job, new Date(NOW))).toEqual({ created: true });
    if (answer) sms.results!.push(answer);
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
  /** notify_cost_krw_total{provider="solapi",channel=…}의 합. 라벨 순서에 기대지 않는다 */
  const costKrw = async (channel: 'ALIMTALK' | 'SMS' | 'LMS'): Promise<number> => {
    const text = String((await svc.management.inject({ method: 'GET', url: '/metrics' })).payload);
    let total = 0;
    for (const line of text.split('\n')) {
      if (!line.startsWith('notify_cost_krw_total{')) continue;
      if (!line.includes('provider="solapi"') || !line.includes(`channel="${channel}"`)) continue;
      total += Number(line.slice(line.lastIndexOf(' ') + 1));
    }
    return total;
  };
  return { svc, store, sendAlimtalk, report, fallbackTotal, deliveryOf, costKrw };
}

describe('F-06-9 N-T29 ⑥ 결과 보고로 확정되는 문자 대체', () => {
  test('N-T29 ⑥-a 동기 응답 ATA로 남은 알림톡 배송에 문자(SMS) 대체 보고가 오면 channel=SMS·requested_channel=ALIMTALK·DELIVERED이고 notify_sms_fallback_total을 한 번 센다', async () => {
    const h = await harness();
    try {
      // 동기 응답은 알림톡 접수(ATA)뿐이다. 발송 기록은 ALIMTALK이고 아직 대체로 세지 않는다
      const job = await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VSMS0000001' });
      expect(h.deliveryOf('M4VSMS0000001')).toMatchObject([{ dedupKey: job.dedupKey, channel: 'ALIMTALK', requestedChannel: 'ALIMTALK', status: 'SENT' }]);
      expect(await h.fallbackTotal()).toBe(0);
      // 결과 보고가 문자(SMS)로 대체됐다고 알리면 200이고, dedup_key 채널 자리는 ALIMTALK 그대로다
      const r = await h.report(JSON.stringify([reportRow('M4VSMS0000001', 'SMS')]));
      expect(r.statusCode, r.payload).toBe(200);
      expect(h.deliveryOf('M4VSMS0000001')).toMatchObject([
        { dedupKey: job.dedupKey, channel: 'SMS', requestedChannel: 'ALIMTALK', status: 'SENT', providerStatus: 'DELIVERED', providerResultCode: '4000' },
      ]);
      expect(job.dedupKey.endsWith(':ALIMTALK')).toBe(true);
      expect(await h.fallbackTotal()).toBe(1);
      // 보고에 실린 받는 번호는 사건 표에 남지 않는다(notify §4.9.3)
      expect(JSON.stringify(h.store.providerEvents)).not.toContain(PHONE_DOMESTIC);
      expect(JSON.stringify(h.store.providerEvents)).not.toContain(PHONE_E164);
    } finally {
      await h.svc.close();
    }
  }, 30_000);

  test('N-T29 ⑥-b 90바이트를 넘어 LMS로 대체된 보고도 대체 한 번이고 원장 채널은 LMS다', async () => {
    const h = await harness();
    try {
      const job = await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VLMS0000002' });
      const r = await h.report(JSON.stringify([reportRow('M4VLMS0000002', 'LMS')]));
      expect(r.statusCode, r.payload).toBe(200);
      // 원장은 실제로 나간 채널 LMS를 그대로 적는다(notify §4.9.3). API 응답에서만 SMS로 접는다
      expect(h.deliveryOf('M4VLMS0000002')).toMatchObject([{ dedupKey: job.dedupKey, channel: 'LMS', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED' }]);
      expect(await h.fallbackTotal()).toBe(1);
    } finally {
      await h.svc.close();
    }
  }, 30_000);

  test('N-T29 ⑥-g 결과 보고로 대체가 확정되면 notify_cost_krw_total은 실제 채널 단가와 같아지고 같은 보고는 다시 세지 않는다', async () => {
    // SMS 대체: 알림톡 13원을 이미 셌으니 차액 5원만 더해 실제 채널 단가 18원이 된다
    const sms = await harness();
    try {
      await sms.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VCOST0000001' });
      expect(await sms.costKrw('ALIMTALK')).toBe(13);
      const raw = JSON.stringify([reportRow('M4VCOST0000001', 'SMS')]);
      expect((await sms.report(raw)).statusCode).toBe(200);
      expect(await sms.costKrw('ALIMTALK')).toBe(13);
      expect(await sms.costKrw('SMS'), 'SMS 보고는 차액 5원만 더한다').toBe(5);
      expect((await sms.costKrw('ALIMTALK')) + (await sms.costKrw('SMS'))).toBe(18);
      // 같은 보고를 다시 받아도 차액을 다시 더하지 않는다
      expect((await sms.report(raw)).statusCode).toBe(200);
      expect(await sms.costKrw('SMS')).toBe(5);
      expect(await sms.fallbackTotal()).toBe(1);
    } finally {
      await sms.svc.close();
    }

    // LMS 대체: 알림톡 13원 + 차액 32원 = LMS 45원. 원장 채널도 LMS다
    const lms = await harness();
    try {
      await lms.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VCOST0000002' });
      const raw = JSON.stringify([reportRow('M4VCOST0000002', 'LMS')]);
      expect((await lms.report(raw)).statusCode).toBe(200);
      expect(await lms.costKrw('ALIMTALK')).toBe(13);
      expect(await lms.costKrw('LMS'), 'LMS 보고는 차액 32원만 더한다').toBe(32);
      expect((await lms.costKrw('ALIMTALK')) + (await lms.costKrw('LMS'))).toBe(45);
      expect((await lms.report(raw)).statusCode).toBe(200);
      expect(await lms.costKrw('LMS')).toBe(32);
      expect(lms.deliveryOf('M4VCOST0000002')).toMatchObject([{ channel: 'LMS', requestedChannel: 'ALIMTALK' }]);
    } finally {
      await lms.svc.close();
    }

    // 동기 응답에서 이미 SMS로 대체된 건은 워커가 18원을 셌으므로 결과 보고가 차액을 더하지 않는다
    const sync = await harness();
    try {
      await sync.sendAlimtalk({ channel: 'SMS', providerMessageId: 'M4VCOST0000003' });
      expect(await sync.costKrw('SMS')).toBe(18);
      expect((await sync.report(JSON.stringify([reportRow('M4VCOST0000003', 'SMS')]))).statusCode).toBe(200);
      expect(await sync.costKrw('SMS')).toBe(18);
      expect(await sync.costKrw('ALIMTALK')).toBe(0);
    } finally {
      await sync.svc.close();
    }
  }, 30_000);

  test('N-T29 ⑥-c 같은 대체 보고를 다시 받으면 200이고 사건 표·배송 기록·대체 수가 늘지 않는다', async () => {
    const h = await harness();
    try {
      await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VDUP0000003' });
      const raw = JSON.stringify([reportRow('M4VDUP0000003', 'SMS')]);
      expect((await h.report(raw)).statusCode).toBe(200);
      const after = { events: structuredClone(h.store.providerEvents), rows: structuredClone(h.deliveryOf('M4VDUP0000003')), total: await h.fallbackTotal() };
      const again = await h.report(raw);
      expect(again.statusCode, again.payload).toBe(200);
      expect(h.store.providerEvents).toEqual(after.events);
      expect(h.deliveryOf('M4VDUP0000003')).toEqual(after.rows);
      expect(await h.fallbackTotal()).toBe(after.total);
    } finally {
      await h.svc.close();
    }
  }, 30_000);

  test('N-T29 ⑥-d 동기 응답에서 이미 문자로 대체됐으면 워커가 그때 한 번 세고 같은 메시지의 대체 보고는 다시 세지 않는다', async () => {
    const h = await harness();
    try {
      const job = await h.sendAlimtalk({ channel: 'SMS', providerMessageId: 'M4VSYNC000004' });
      expect(h.deliveryOf('M4VSYNC000004')).toMatchObject([{ dedupKey: job.dedupKey, channel: 'SMS', requestedChannel: 'ALIMTALK' }]);
      expect(await h.fallbackTotal()).toBe(1);
      const r = await h.report(JSON.stringify([reportRow('M4VSYNC000004', 'SMS')]));
      expect(r.statusCode, r.payload).toBe(200);
      expect(h.deliveryOf('M4VSYNC000004')).toMatchObject([{ channel: 'SMS', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED' }]);
      expect(await h.fallbackTotal()).toBe(1);
    } finally {
      await h.svc.close();
    }
  }, 30_000);

  test('N-T29 ⑥-e 알림톡으로 닿았다는 결과 보고(ATA 4000)는 문자 대체로 세지 않고 배송 기록 channel을 ALIMTALK로 둔다', async () => {
    const h = await harness();
    try {
      const job = await h.sendAlimtalk({ channel: 'ALIMTALK', providerMessageId: 'M4VATA0000005' });
      const r = await h.report(JSON.stringify([reportRow('M4VATA0000005', 'ATA')]));
      expect(r.statusCode, r.payload).toBe(200);
      expect(h.deliveryOf('M4VATA0000005')).toMatchObject([{ dedupKey: job.dedupKey, channel: 'ALIMTALK', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED' }]);
      expect(await h.fallbackTotal()).toBe(0);
    } finally {
      await h.svc.close();
    }
  }, 30_000);

  // real-time: 실제 SolapiSmsTransport는 환경 값으로 조립돼 실제 시계로 HMAC date를 만들고 fetch로 HTTP 주소에 보낸다.
  // 그 요청을 흉내가 실제 HTTP로 받아야 짝이 맞는지 볼 수 있어 루프백 빈 포트 0을 열고(시험 끝에 닫는다), 흉내·웹훅 서명 검증도 실제 시계를 쓴다 F-06-9 RV-B-01
  test('N-T29 ⑥-f 무대 덧씌우기와 같은 환경 값으로 조립한 실제 Solapi 전송기가 흉내(fallback-sms)에 알림톡을 보내고 흉내의 서명 보고가 공개 웹훅에 닿으면 원장 channel=SMS·대체 한 번이다', async () => {
    const { startSolapiSim }: SolapiSimModule = await import(SOLAPI_SIM_MODULE);
    const apiKey = 'NCSPAIRTEST01';
    const apiSecret = randomBytes(24).toString('hex');
    const webhookSecret = randomBytes(32).toString('base64url');
    const webhookKeyHex = createHash('sha1').update(webhookSecret, 'utf8').digest('hex');
    let inject: ((url: string, init: SimPostInit) => Promise<{ status: number; text(): Promise<string> }>) | undefined;
    // 흉내의 결과 보고를 무대의 core-svc Service 대신 같은 프로세스의 공개 웹훅 입구로 잇는다(경로는 흉내 설정의 보고 주소에서 가져온다)
    const running = await startSolapiSim({
      apiKey,
      apiSecret,
      webhookKeyHex,
      reportUrl: 'http://core-svc.core.svc.cluster.local:8080/v1/notify-webhooks/solapi',
      mode: 'fallback-sms',
      reportDelayMs: 0,
      post: (url, init) => {
        if (!inject) throw new Error('core-svc가 아직 뜨지 않았다');
        return inject(url, init);
      },
    });
    // 계획 B-1의 덧씌우기 값(notify-stage.mjs SMS_STAGE_MODES['solapi-sim'])과 같은 이름·꼴. 보내는 주소만 루프백 흉내다
    const h = await harness({
      env: {
        PEAKET_ENV: 'ci',
        PEAKET_NOTIFY_SMS_PROVIDER: 'solapi',
        PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'solapi',
        PEAKET_SOLAPI_API_KEY: apiKey,
        PEAKET_SOLAPI_API_SECRET: apiSecret,
        PEAKET_SOLAPI_SENDER_NUMBER: '0215440000',
        PEAKET_NOTIFY_SMS_RATE_PER_SEC: '5',
        PEAKET_NOTIFY_SMS_WEBHOOK_SECRET: webhookKeyHex,
        PEAKET_SOLAPI_ALIMTALK_PF_ID: 'KA01PFPAIRTEST',
        PEAKET_NOTIFY_ALIMTALK_TEMPLATES: 'BOOKING_CONFIRMED:ko:v1=SIMTPL1',
        PEAKET_SOLAPI_TEMPLATE_IDS: 'BOOKING_CONFIRMED:ko:v1=SIMTPL1',
        PEAKET_SOLAPI_BASE_URL: `${running.url}/messages/v4/send-many/detail`,
        PEAKET_NOTIFY_TEST_ALLOWLIST: PHONE_DOMESTIC,
      },
    });
    inject = async (url, init) => {
      const r = await h.svc.http.inject({ method: 'POST', url: new URL(url).pathname, headers: init.headers, payload: init.body });
      return { status: r.statusCode, text: async () => r.payload };
    };
    try {
      const job = await h.sendAlimtalk();
      await running.sim.settled();
      // 흉내가 실제 전송기의 요청을 거절하지 않았고(인증·본문 모양), 알림톡 하나를 대체 허용으로 받았다
      expect(running.sim.rejected).toEqual([]);
      expect(running.sim.messages).toHaveLength(1);
      const msg = running.sim.messages[0]!;
      expect(msg).toMatchObject({ to: PHONE_DOMESTIC, from: '0215440000', country: '82', type: 'ATA' });
      expect(msg.kakaoOptions).toMatchObject({ pfId: 'KA01PFPAIRTEST', templateId: 'SIMTPL1', disableSms: false });
      expect(Object.keys(msg.kakaoOptions?.variables ?? {}).sort()).toEqual(['공연명', '회차일시'].sort());
      // 전송기가 흉내의 접수 응답(ATA·2000)을 읽어 그 messageId로 발송 기록을 남겼다
      expect(h.deliveryOf(msg.messageId)).toMatchObject([{ dedupKey: job.dedupKey, requestedChannel: 'ALIMTALK', status: 'SENT' }]);
      // 흉내의 서명 보고(본문 바이트로 SMS·LMS, 4000)를 공개 웹훅이 200으로 받아 원장에 붙였다
      expect(running.sim.reports.map((r) => [r.messageId, r.attempt, r.type, r.statusCode, r.coreStatus])).toEqual([
        [msg.messageId, 'first', textBytes(msg.text) <= 90 ? 'SMS' : 'LMS', '4000', 200],
      ]);
      expect(h.store.providerEvents.filter((e) => e.providerMessageId === msg.messageId)).toHaveLength(1);
      expect(h.deliveryOf(msg.messageId)).toMatchObject([{ providerStatus: 'DELIVERED', providerResultCode: '4000' }]);
      // 그 보고로 대체가 확정된다(정본 N-T29 ⑥)
      expect(h.deliveryOf(msg.messageId)).toMatchObject([{ channel: 'SMS', requestedChannel: 'ALIMTALK' }]);
      expect(await h.fallbackTotal()).toBe(1);
    } finally {
      await h.svc.close();
      await running.close();
    }
  }, 30_000);
});

/** 흉내가 결과 보고를 보낼 때 넘기는 요청 */
interface SimPostInit {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}
/** 흉내 모듈(tools/local/e2e/solapi-sim.mjs, Node 표준만) 가운데 이 시험이 쓰는 모양. 모듈은 실행 때 가져온다(JS라 타입 검사 범위에 넣지 않는다) */
interface SolapiSimModule {
  startSolapiSim(o: {
    apiKey: string;
    apiSecret: string;
    webhookKeyHex: string;
    reportUrl: string;
    mode?: 'alimtalk-ok' | 'fallback-sms' | 'reject';
    reportDelayMs?: number;
    post?: (url: string, init: SimPostInit) => Promise<{ status: number; text(): Promise<string> }>;
  }): Promise<{
    url: string;
    sim: {
      settled(): Promise<void>;
      messages: { messageId: string; to: string; from: string; country?: string; text: string; type: string; kakaoOptions?: { pfId: string; templateId: string; variables?: Record<string, string>; disableSms?: boolean } }[];
      rejected: { status: number; reason: string }[];
      reports: { messageId: string; attempt: 'first' | 'resend'; type: string; statusCode: string; coreStatus: number | null }[];
    };
    close(): Promise<void>;
  }>;
}
/** 저장소의 흉내 원본(의존 선언 밖 상대 경로, 무대와 같은 파일) */
const SOLAPI_SIM_MODULE = new URL('../../../tools/local/e2e/solapi-sim.mjs', import.meta.url).href;
