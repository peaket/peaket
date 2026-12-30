// 알림 보안 추적 표(docs/security/asvs/notify.md) 가운데 다른 알림 시험이 보지 않는 항목.
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { encryptWebPush, pushTopic, vapidAuthorization } from '../src/modules/notify/domain/push-crypto.js';
import {
  FakeMailTransport,
  FakePushTransport,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  MemoryWebhookStore,
  newWebhookSecret,
  ProviderEvents,
  SesMailTransport,
} from '../src/modules/notify/index.js';
import { renderBookingConfirmed } from '../src/modules/notify/templates/booking-confirmed/index.js';
import { OPTOUT_KEY, pushKeyPair, rfc8291Decrypt, seedEvent, vapidKeys } from './fan-notify-support.js';
import { FakeIdentity, fan, logSinkUnit, NOW_MS } from './support.js';

const SRC = new URL('../src/modules/notify/', import.meta.url);
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ f, text: readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8') }));
const SELLER = { legalName: '(주)공연', representative: '홍길동', address: '서울', phone: '02-0000-0000', email: 'seller@example.com', businessRegNo: '000-00-00000', mailOrderReportNo: '2026-서울-0001', exemptionBasis: null };
const email = (productionName: string) =>
  renderBookingConfirmed('ko', {
    vars: { productionName, venueName: '홀', eventStartsAt: '2026-12-24T19:00:00+09:00', seatSummary: 'R석 2매', amount: 1000, bookingNoLast4: '0001', orderId: 'o/1?x' },
    seller: SELLER as never,
    customerCenterUrl: 'https://peaket.example/help',
    publicOrigin: 'https://peaket.example',
    refundFees: [],
  });

describe('인코딩과 주입', () => {
  test('메일 HTML은 그릴 때 한 번만 이스케이프하고 평문·저장값은 원문 그대로다 [ASVS v5.0.0-1.1.2] [ASVS v5.0.0-1.2.1]', () => {
    const r = email('<b>톰&제리</b> &amp;');
    expect(r.html).toContain('&lt;b&gt;톰&amp;제리&lt;/b&gt; &amp;amp;');
    expect(r.html).not.toContain('<b>톰');
    expect(r.text).toContain('<b>톰&제리</b> &amp;');
    expect(r.html, '주문 번호는 경로 마디로 인코딩한다').toContain('/my/orders/o%2F1%3Fx');
  });

  test('공연명 속의 자리표시자·바꾸기 글자는 해석하지 않고 그대로 나온다 [ASVS v5.0.0-1.3.10] [ASVS v5.0.0-1.3.7]', () => {
    for (const name of ["$& $1 $$ $` $'", '{seller}', '%s {production}']) {
      const r = email(name);
      expect(r.subject, name).toBe(`[피켓] ${name} 예매가 확정되었습니다`);
      expect(r.text).toContain(name);
    }
  });

  test('메일 제목의 공연명에서 줄바꿈·제어 문자를 지우고, 머리글 값에 줄바꿈이 있으면 보내지 않는다 [ASVS v5.0.0-1.3.3] [ASVS v5.0.0-1.3.11]', async () => {
    const subject = email('겨울\r\nBcc: evil@example.com\u0000 콘서트').subject;
    expect(subject.replace(/ +/g, ' ')).toBe('[피켓] 겨울 Bcc: evil@example.com 콘서트 예매가 확정되었습니다');
    expect(subject).not.toMatch(/[\u0000-\u001f\u007f]/);
    let calls = 0;
    const ses = new SesMailTransport({
      client: { send: async () => ((calls += 1), {}) }, region: 'ap-northeast-2', snsTopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:t',
      from: 'no-reply@notify.peaket.example', fromDomain: 'notify.peaket.example', configurationSet: 'peaket-notify',
    });
    await expect(ses.send({ to: 'fan@example.com', subject, body: 'x', headers: { 'List-Unsubscribe': '<https://peaket.example/>\r\nBcc: evil@example.com' }, messageKey: 'k' })).rejects.toMatchObject({ kind: 'PERMANENT' });
    expect(calls).toBe(0);
  });

  test('웹 푸시 Topic은 종류와 대상의 HMAC 16진 32자라 대상 ID나 바깥 글자가 머리에 들지 않는다 [ASVS v5.0.0-1.3.3] [ASVS v5.0.0-14.2.3]', () => {
    const a = pushTopic(OPTOUT_KEY, 'REFUNDED', 'order-1\r\nx: y');
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(pushTopic(OPTOUT_KEY, 'REFUNDED', 'order-2')).not.toBe(a);
    expect(pushTopic(vapidKeys().publicKey, 'REFUNDED', 'order-1\r\nx: y'), '키를 모르면 같은 값을 만들 수 없다').not.toBe(a);
  });

  test('알림 코드의 SQL은 값을 이어 붙이지 않는다: 원문 SQL 조각 함수와 문자열 쿼리가 없다 [ASVS v5.0.0-1.2.4]', () => {
    expect(sources.length).toBeGreaterThan(50);
    for (const { f, text } of sources) {
      expect(text, f).not.toMatch(/\bsql\s*\.\s*raw\s*\(|\bsql\.identifier\s*\(/);
      expect(text, f).not.toMatch(/\.query\(\s*[`'"]/);
    }
  });

  test('알림 코드는 글자를 코드로 실행하지 않고 TLS 확인을 끄지 않는다 [ASVS v5.0.0-1.3.2] [ASVS v5.0.0-12.3.2]', () => {
    for (const { f, text } of sources) {
      expect(text, f).not.toMatch(/\beval\s*\(|new\s+Function\s*\(|set(?:Timeout|Interval)\s*\(\s*['"`]/);
      expect(text, f).not.toMatch(/rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|insecureSkip/i);
    }
  });
});

describe('암호', () => {
  test('웹 푸시 본문은 AES-128-GCM이라 한 비트만 바꿔도 풀리지 않고, 같은 글도 보낼 때마다 임시 키와 salt가 다르다 [ASVS v5.0.0-11.3.1] [ASVS v5.0.0-11.3.2] [ASVS v5.0.0-11.3.3] [ASVS v5.0.0-11.5.1]', () => {
    const ua = pushKeyPair();
    const body = encryptWebPush('안녕', ua.p256dh, ua.auth);
    expect(rfc8291Decrypt(body, ua)).toBe('안녕');
    const broken = Buffer.from(body);
    broken[broken.length - 1]! ^= 1;
    expect(() => rfc8291Decrypt(broken, ua)).toThrow();
    const again = encryptWebPush('안녕', ua.p256dh, ua.auth);
    expect(again.subarray(0, 16).equals(body.subarray(0, 16)), 'salt').toBe(false);
    expect(again.subarray(21, 86).equals(body.subarray(21, 86)), '임시 공개키').toBe(false);
  });

  test('서명과 토큰은 상수 시간 비교로만 견준다: 서명·HMAC 값을 ===로 견주는 곳이 없다 [ASVS v5.0.0-11.2.4]', () => {
    const verifiers = sources.filter(({ text }) => /timingSafeEqual\(/.test(text)).map(({ f }) => f.replaceAll('\\', '/').split('/').at(-1));
    expect(verifiers).toEqual(expect.arrayContaining(['fan-notify.ts', 'provider-webhook.ts']));
    for (const { f, text } of sources) expect(text, f).not.toMatch(/\b\w*(?:signature|hmac|digest)\w*\s*[!=]==?\s*(?!undefined|null|''|0)\w/i);
  });

  test('웹훅 비밀은 32바이트 난수다 [ASVS v5.0.0-11.5.1]', () => {
    const secrets = Array.from({ length: 50 }, newWebhookSecret);
    expect(new Set(secrets).size).toBe(50);
    for (const s of secrets) expect(Buffer.from(s.slice('whsec_'.length), 'base64')).toHaveLength(32);
  });

  test('VAPID 토큰은 푸시 서비스 출처마다 따로 만들고 12시간 뒤 끝난다 [ASVS v5.0.0-13.2.1]', () => {
    const keys = vapidKeys();
    const claims = (aud: string) => JSON.parse(Buffer.from(vapidAuthorization(keys, aud, NOW_MS).split('t=')[1]!.split('.')[1]!, 'base64url').toString()) as { aud: string; exp: number };
    expect(claims('https://fcm.googleapis.com')).toMatchObject({ aud: 'https://fcm.googleapis.com', exp: NOW_MS / 1000 + 12 * 60 * 60 });
    expect(claims('https://web.push.apple.com').aud).toBe('https://web.push.apple.com');
  });
});

describe('HTTP 경계와 기록', () => {
  const PUBLIC = [{ address: '142.250.196.110', family: 4 }];
  async function stage() {
    const repo = new MemoryCatalogRepository();
    const store = new MemoryFanNotifyStore();
    const webhooks = new MemoryWebhookStore();
    const identity = new FakeIdentity();
    const sink = logSinkUnit();
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((l: unknown) => void lines.push(String(l)));
    const svc = await createService({
      name: 'core-svc',
      module: AppModule.register({
        memory: true, catalog: repo,
        notify: { store: webhooks, fanNotify: { store, mail: new FakeMailTransport(), push: new FakePushTransport(), recipients: new MemoryRecipientDirectory(), optOutKey: OPTOUT_KEY, lookup: async (h) => (h.startsWith('private.') ? [{ address: '10.0.0.8', family: 4 }] : h.startsWith('gone.') ? Promise.reject(new Error('ENOTFOUND')) : PUBLIC) } },
      }),
      // 정상 요청 기록은 기본으로 10건에 1건만 남는다. 기록에 무엇이 남는지 보므로 모두 남긴다
      env: { PEAKET_ENV: 'ci', PEAKET_LOG_SAMPLE_ONE_IN: '1' },
      clock: fakeClock({ now: NOW_MS }),
      logDestination: sink.stream,
      adminAuthz: identity,
    });
    const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, body?: unknown) =>
      svc.http.inject({ method, url, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
    const security = () => lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => 'security' in l);
    return { svc, repo, store, webhooks, identity, sink, call, security, text: () => `${lines.join('\n')}\n${sink.text()}`, close: async () => { await svc.close(); spy.mockRestore(); } };
  }

  test('N-T12 수신 거부 토큰 원문은 요청 기록에 남지 않고 경로 틀만 남는다. 틀린 토큰은 보안 사건 한 줄이다 [ASVS v5.0.0-16.3.3]', async () => {
    const t = await stage();
    try {
      const token = Buffer.from(`${randomUUID()}0123456789abcdef`, 'utf8').toString('base64url');
      const r = await t.svc.http.inject({ method: 'POST', url: `/v1/subscription-opt-outs/${token}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'List-Unsubscribe=One-Click' });
      expect(r.statusCode).toBe(200);
      await vi.waitFor(() => expect(t.sink.text()).toContain('/v1/subscription-opt-outs/'));
      expect(t.text()).not.toContain(token);
      expect(t.security()).toEqual([{ level: 'warn', security: 'notify_opt_out_token_invalid' }]);
    } finally {
      await t.close();
    }
  });

  test('허용 목록 밖·사설로 풀리는·풀리지 않는 구독 주소와 다른 계정으로 옮겨 묶인 구독을 주소·계정 없이 남긴다 [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.4.1]', async () => {
    const t = await stage();
    try {
      const { p256dh, auth } = pushKeyPair();
      const a = randomUUID();
      const b = randomUUID();
      const register = (account: string, endpoint: string) => t.call('POST', '/v1/push-subscriptions', fan(account), { endpoint, keys: { p256dh, auth } });
      for (const host of ['evil.example', 'private.push.apple.com', 'gone.push.apple.com']) expect((await register(a, `https://${host}/send/secret-id`)).statusCode, host).toBe(422);
      expect((await register(a, 'https://fcm.googleapis.com/send/secret-id')).statusCode).toBe(201);
      expect((await register(b, 'https://fcm.googleapis.com/send/secret-id')).statusCode).toBe(200);
      expect(t.security()).toEqual([
        ...[1, 2, 3].map(() => ({ level: 'warn', security: 'notify_push_subscription_rejected', reason: 'PUSH_SERVICE_NOT_ALLOWED' })),
        { level: 'warn', security: 'notify_push_subscription_rebound', service: 'FCM' },
      ]);
      for (const secret of ['secret-id', p256dh, auth, JSON.stringify(a), JSON.stringify(b)]) expect(JSON.stringify(t.security())).not.toContain(secret);
      expect(t.text()).not.toContain('secret-id');
    } finally {
      await t.close();
    }
  });

  test('웹훅 주소 거절·비밀 재발급·남의 끝점 접근을 남기고, 비밀 원문은 남기지 않는다 [ASVS v5.0.0-16.3.2] [ASVS v5.0.0-16.3.3]', async () => {
    const t = await stage();
    try {
      const mine = t.identity.partner(randomUUID());
      const other = t.identity.partner(randomUUID());
      expect((await t.call('POST', '/v1/partner/webhooks', { ...mine, 'idempotency-key': randomUUID() }, { url: 'https://10.0.0.5/', eventTypes: ['order.confirmed'] })).statusCode).toBe(400);
      const created = JSON.parse((await t.call('POST', '/v1/partner/webhooks', { ...mine, 'idempotency-key': randomUUID() }, { url: 'https://partner.example.com/hook', eventTypes: ['order.confirmed'] })).payload);
      t.webhooks.endpoints.get(created.endpointId)!.secretIssuedAt = new Date(NOW_MS - 120_000);
      expect((await t.call('GET', `/v1/partner/webhooks/${created.endpointId}/deliveries`, other)).statusCode).toBe(404);
      const rotated = JSON.parse((await t.call('POST', `/v1/partner/webhooks/${created.endpointId}/secret-rotations`, { ...mine, 'idempotency-key': randomUUID() })).payload);
      expect(t.security().map((l) => l.security)).toEqual(['notify_webhook_url_rejected', 'notify_webhook_access_denied', 'notify_webhook_secret_rotated']);
      for (const secret of [created.secret, rotated.secret]) expect(t.text()).not.toContain(secret);
    } finally {
      await t.close();
    }
  });

  test('신청과 웹훅 등록은 application/json 밖의 본문을 415로 거절해 단순 양식 요청으로 부를 수 없다 [ASVS v5.0.0-3.5.2]', async () => {
    const t = await stage();
    try {
      const { eventId } = seedEvent(t.repo);
      const targets = [[`/v1/events/${eventId}/subscriptions`, fan(), 'kind=OPEN'], ['/v1/partner/webhooks', { ...t.identity.partner(randomUUID()), 'idempotency-key': randomUUID() }, 'url=https%3A%2F%2Fpartner.example.com%2Fhook']] as const;
      for (const [url, headers, payload] of targets)
        for (const type of ['application/x-www-form-urlencoded', 'text/plain'])
          expect((await t.svc.http.inject({ method: 'POST', url, headers: { ...headers, 'content-type': type }, payload })).statusCode, `${url} ${type}`).toBe(415);
      expect([t.store.subscriptions.size, t.webhooks.endpoints.size]).toEqual([0, 0]);
    } finally {
      await t.close();
    }
  });

  test('화면을 거치지 않고 불러도 서버가 로그인과 역할을 본다: 신분 없는 요청은 401, 관리자가 아닌 파트너의 웹훅 등록은 403이다 [ASVS v5.0.0-8.3.1] [ASVS v5.0.0-8.2.1]', async () => {
    const t = await stage();
    try {
      const { eventId } = seedEvent(t.repo);
      expect((await t.call('POST', `/v1/events/${eventId}/subscriptions`, {}, { kind: 'OPEN' })).statusCode).toBe(401);
      expect((await t.call('GET', '/v1/partner/webhooks', {})).statusCode).toBe(401);
      const member = t.identity.partner(randomUUID(), 'partner_member');
      expect((await t.call('POST', '/v1/partner/webhooks', { ...member, 'idempotency-key': randomUUID() }, { url: 'https://partner.example.com/hook', eventTypes: ['order.confirmed'] })).statusCode).toBe(403);
      expect([t.store.subscriptions.size, t.webhooks.endpoints.size]).toEqual([0, 0]);
    } finally {
      await t.close();
    }
  });

  test('신청·구독 본문의 모르는 칸은 거절하고 nightPush는 불리언만 받으며, 개인 응답은 캐시하지 않는다 [ASVS v5.0.0-15.3.3] [ASVS v5.0.0-15.3.5] [ASVS v5.0.0-14.2.2] [ASVS v5.0.0-14.3.2]', async () => {
    const t = await stage();
    try {
      const me = fan();
      const { eventId } = seedEvent(t.repo);
      const url = `/v1/events/${eventId}/subscriptions`;
      for (const body of [{ kind: 'OPEN', accountId: randomUUID() }, { kind: 'OPEN', sentCount: 0 }, { kind: 'OPEN', nightPush: 'true' }, { kind: 'OPEN', nightPush: 1 }]) {
        const r = await t.call('POST', url, me, body);
        expect(r.statusCode, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
        expect(r.statusCode, JSON.stringify(body)).toBeLessThan(500);
      }
      expect(t.store.subscriptions.size).toBe(0);
      const ok = await t.call('POST', url, me, { kind: 'OPEN', nightPush: true });
      expect(ok.statusCode).toBe(201);
      for (const r of [ok, await t.call('GET', '/v1/subscriptions', me)]) expect(r.headers['cache-control']).toContain('no-store');
    } finally {
      await t.close();
    }
  });

  test('대행사 결과 웹훅의 서명이 틀리면 보안 사건으로 남고 본문은 남지 않는다 [ASVS v5.0.0-16.3.3]', async () => {
    const logs: Record<string, unknown>[] = [];
    const events = new ProviderEvents({ wiring: { sms: { secret: 'a'.repeat(40), now: () => NOW_MS } }, store: new MemoryFanNotifyStore(), log: (l) => logs.push(l) });
    const raw = Buffer.from(JSON.stringify([{ messageId: 'm', statusCode: '4000', to: '01012345678' }]));
    const signature = `t=${NOW_MS / 1000},v1=${'0'.repeat(64)}`;
    await expect(events.sms(raw, { 'x-solapi-signature': signature, 'x-solapi-event-name': 'SINGLE-REPORT' })).rejects.toThrow();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'warn', security: 'notify_provider_webhook_rejected', provider: 'solapi' });
    expect(JSON.stringify(logs)).not.toContain('01012345678');
    // 비교는 걸린 시간으로 앞 글자를 알 수 없는 함수로 한다
    expect(sources.find(({ f }) => f.endsWith(join('domain', 'provider-webhook.ts')))!.text).toContain('timingSafeEqual(');
  });
});
