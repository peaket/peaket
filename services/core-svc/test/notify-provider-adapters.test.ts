// F-06-6 GAT-250 B1~B6: SES·Solapi 운영 어댑터의 요청 모양·오류 분류·한도·알림톡 payload.
// 실제 네트워크를 쓰지 않는다. SES 클라이언트와 Solapi fetch는 시험이 준 가짜다(경계 가짜).
// 정본: docs/features/notify.md §4.4·§10, docs/review/plans/F-06-6.md §3.2·§3.3.
import { createHash, createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { MailTransportError, SmsTransportError, type MailMessage } from '../src/modules/notify/index.js';

interface SesInput {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  ReplyToAddresses?: string[];
  Content: {
    Simple: {
      Subject: { Data: string; Charset?: string };
      Body: { Text: { Data: string; Charset?: string }; Html?: { Data: string; Charset?: string } };
      Headers?: { Name: string; Value: string }[];
    };
  };
  ConfigurationSetName: string;
  EmailTags: { Name: string; Value: string }[];
}
interface SesClient {
  send(input: SesInput): Promise<{ MessageId?: string }>;
}
interface SesOptions {
  client: SesClient;
  region: string;
  snsTopicArn: string;
  from: string;
  fromDomain: string;
  configurationSet: string;
  replyTo?: string;
  ratePerSec?: number;
  clock?: () => number;
  log?: (line: Record<string, unknown>) => void;
}
interface SesTransport {
  send(input: MailMessage): Promise<{ providerMessageId?: string }>;
  describe?(): Record<string, unknown>;
}
interface SolapiResult {
  status: number;
  headers?: Record<string, string>;
  text(): Promise<string>;
}
interface SolapiOptions {
  apiKey: string;
  apiSecret: string;
  senderNumber: string;
  ratePerSec?: number;
  clock?: () => number;
  fetch: (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<SolapiResult>;
  alimtalk?: { pfId: string; templates: Record<string, string> };
  log?: (line: Record<string, unknown>) => void;
}
interface SolapiTransport {
  send(input: { to: string; body: string; messageKey: string; kind?: string; templateVariables?: Record<string, string> }): Promise<{ providerMessageId?: string }>;
  describe?(): Record<string, unknown>;
}

const sesUrl = new URL('../src/modules/notify/adapters/ses-mail-transport.ts', import.meta.url).href;
const solapiUrl = new URL('../src/modules/notify/adapters/solapi-sms-transport.ts', import.meta.url).href;
const sesPath = fileURLToPath(sesUrl);
const solapiPath = fileURLToPath(solapiUrl);

const loadSes = async (): Promise<{ SesMailTransport?: new (o: SesOptions) => SesTransport }> =>
  (await import(/* @vite-ignore */ sesUrl)) as { SesMailTransport?: new (o: SesOptions) => SesTransport };
const loadSolapi = async (): Promise<{ SolapiSmsTransport?: new (o: SolapiOptions) => SolapiTransport }> =>
  (await import(/* @vite-ignore */ solapiUrl)) as { SolapiSmsTransport?: new (o: SolapiOptions) => SolapiTransport };

const mail = (over: Partial<MailMessage> = {}): MailMessage => ({
  to: 'fan@example.com',
  subject: '환급이 완료되었습니다',
  body: '환급 금액 110,000원이 결제 수단으로 돌아갑니다.',
  headers: {
    'content-type': 'text/plain; charset=utf-8',
    'list-unsubscribe': '<https://peaket.example/v1/subscription-opt-outs/token>',
    'list-unsubscribe-post': 'List-Unsubscribe=One-Click',
    'x-other': 'drop-me',
  },
  messageKey: 'REFUNDED:01900000-0000-7000-8000-0000000000d1:01900000-0000-7000-8000-0000000000a1:EMAIL',
  ...over,
});

const sesBase = (client: SesClient, over: Partial<SesOptions> = {}): SesOptions => ({
  client,
  region: 'ap-northeast-2',
  snsTopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:peaket-notify-events',
  from: 'no-reply@notify.peaket.example',
  fromDomain: 'notify.peaket.example',
  configurationSet: 'peaket-notify-events',
  ...over,
});

const sesError = (status: number, retryAfter?: string): Error =>
  Object.assign(new Error(`ses-${status}`), {
    $metadata: { httpStatusCode: status },
    status,
    ...(retryAfter ? { $response: { headers: { 'retry-after': retryAfter } } } : {}),
  });
const jsonOk = (body: unknown): SolapiResult => ({ status: 200, text: async () => JSON.stringify(body) });
const jsonStatus = (status: number, headers?: Record<string, string>): SolapiResult => ({ status, headers, text: async () => '{"error":"x"}' });

describe('GAT-250 B 운영 대행 어댑터', () => {
  test('GAT-250 B1 SES 요청은 발신 도메인·평문 본문·허용 머리·해시 태그 하나만 보내고 CR/LF가 든 머리와 제목을 거부한다 [ASVS v5.0.0-1.3.11]', async () => {
    expect(existsSync(sesPath)).toBe(true);
    if (!existsSync(sesPath)) return;
    const { SesMailTransport } = await loadSes();
    expect(typeof SesMailTransport).toBe('function');
    if (typeof SesMailTransport !== 'function') return;

    const sent: SesInput[] = [];
    const t = new SesMailTransport(sesBase({ send: async (input) => { sent.push(input); return { MessageId: 'ses-1' }; } }));
    const r = await t.send(mail({ html: '<p>환급 금액 110,000원</p>' }));

    expect(sent).toHaveLength(1);
    const s = sent[0]!;
    expect(s.FromEmailAddress).toBe('no-reply@notify.peaket.example');
    expect(s.Destination.ToAddresses).toEqual(['fan@example.com']);
    expect(s.ConfigurationSetName).toBe('peaket-notify-events');
    expect(s.Content.Simple.Subject.Data).toBe('환급이 완료되었습니다');
    expect(s.Content.Simple.Body.Text.Data).toContain('110,000원');
    expect(s.Content.Simple.Body.Html?.Data).toContain('<p>환급 금액 110,000원</p>');
    expect(s.Content.Simple.Body.Html?.Charset).toBe('UTF-8');
    expect((s.Content.Simple.Headers ?? []).map((h) => h.Name.toLowerCase())).toEqual(['list-unsubscribe', 'list-unsubscribe-post']);
    expect(s.EmailTags).toEqual([{ Name: 'peaket-dedup', Value: createHash('sha256').update(mail().messageKey, 'utf8').digest('base64url') }]);
    expect(s.EmailTags[0]!.Value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.EmailTags[0]!.Value).not.toContain('01900000');
    expect(r.providerMessageId).toBe('ses-1');

    await expect(t.send(mail({ headers: { 'list-unsubscribe': '<https://peaket.example/x>\r\nBcc: evil@example.com' } }))).rejects.toMatchObject({
      name: 'MailTransportError',
      kind: 'PERMANENT',
    });
    for (const subject of ['환급 완료\r\nBcc: evil@example.com', '환급\n완료']) {
      await expect(t.send(mail({ subject }))).rejects.toMatchObject({ name: 'MailTransportError', kind: 'PERMANENT' });
    }
    expect(sent).toHaveLength(1);
  });

  test('GAT-250 B2 SES 오류는 400 영구, 429·5xx·연결 실패는 재시도, 시간 초과·끊김·300·418은 결과 모름이고 Retry-After를 읽는다', async () => {
    expect(existsSync(sesPath)).toBe(true);
    if (!existsSync(sesPath)) return;
    const { SesMailTransport } = await loadSes();
    if (typeof SesMailTransport !== 'function') return;

    for (const [status, kind] of [[400, 'PERMANENT'], [401, 'RETRYABLE'], [403, 'RETRYABLE'], [404, 'RETRYABLE'], [409, 'RETRYABLE'], [429, 'RETRYABLE'], [500, 'RETRYABLE'], [503, 'RETRYABLE'], [300, 'UNKNOWN'], [418, 'UNKNOWN']] as const) {
      const t = new SesMailTransport(sesBase({ send: async () => { throw sesError(status); } }));
      await expect(t.send(mail())).rejects.toMatchObject({ name: 'MailTransportError', kind });
    }
    const limited = new SesMailTransport(sesBase({ send: async () => { throw sesError(429, '300'); } }));
    await expect(limited.send(mail())).rejects.toMatchObject({ kind: 'RETRYABLE', retryAfterMs: 300_000 });
    // 응답 없이 끝나면 SES가 받았는지 모른다(notify §10). 연결 전 실패만 확실히 보내지 않은 것이다
    for (const [failure, kind] of [
      [{ name: 'TimeoutError' }, 'UNKNOWN'],
      [{ code: 'ETIMEDOUT' }, 'UNKNOWN'],
      [{ code: 'ECONNRESET' }, 'UNKNOWN'],
      [{ code: 'ENOTFOUND' }, 'RETRYABLE'],
      [{ code: 'ECONNREFUSED' }, 'RETRYABLE'],
    ] as const) {
      const t = new SesMailTransport(sesBase({ send: async () => { throw Object.assign(new Error('x'), failure); } }));
      await expect(t.send(mail()), JSON.stringify(failure)).rejects.toMatchObject({ kind });
    }
    expect(new MailTransportError('RETRYABLE', 'x', 429).status).toBe(429);

    const logs: Record<string, unknown>[] = [];
    const leaky = new SesMailTransport(
      sesBase({ send: async () => { throw new Error('Authorization: HMAC-SHA256 apiKey=test-api-key, signature=test-api-secret'); } }, { log: (line) => logs.push(line) }),
    );
    const err = await leaky.send(mail()).catch((e: unknown) => e);
    expect(String(err)).not.toContain('test-api-secret');
    expect(String(err)).not.toContain('test-api-key');
    expect(JSON.stringify(logs)).not.toContain('test-api-secret');
  });

  test('GAT-250 B3 SES 한도는 ratePerSec까지만 부르고 그 뒤는 재시도로 돌려준다', async () => {
    expect(existsSync(sesPath)).toBe(true);
    if (!existsSync(sesPath)) return;
    const { SesMailTransport } = await loadSes();
    if (typeof SesMailTransport !== 'function') return;

    let now = 1_000;
    let calls = 0;
    const t = new SesMailTransport(sesBase({ send: async () => { calls += 1; return { MessageId: `s-${calls}` }; } }, { ratePerSec: 2, clock: () => now }));
    await t.send(mail());
    await t.send(mail());
    await expect(t.send(mail())).rejects.toMatchObject({ kind: 'RETRYABLE', message: /rate/ });
    expect(calls).toBe(2);
    now = 2_000;
    await t.send(mail());
    expect(calls).toBe(3);
  });

  test('GAT-250 B4 Solapi 요청은 HMAC 인증·발신번호·본문을 보내고 messageId를 돌려준다', async () => {
    expect(existsSync(solapiPath)).toBe(true);
    if (!existsSync(solapiPath)) return;
    const { SolapiSmsTransport } = await loadSolapi();
    expect(typeof SolapiSmsTransport).toBe('function');
    if (typeof SolapiSmsTransport !== 'function') return;

    const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    const now = Date.UTC(2026, 10, 28, 0, 0, 0);
    const t = new SolapiSmsTransport({
      apiKey: 'test-api-key',
      apiSecret: 'test-api-secret',
      senderNumber: '01012345678',
      clock: () => now,
      fetch: async (url, init) => { calls.push({ url, init }); return jsonOk({ messageId: 'solapi-1' }); },
    });
    const r = await t.send({ to: '01099998888', body: '[피켓] 공연 전날 월렛을 열어 주세요', messageKey: 'WALLET_OPEN_REMINDER:e1:a1:SMS' });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.solapi.com/messages/v4/send-many/detail');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body)).toEqual({ messages: [{ to: '01099998888', from: '01012345678', text: '[피켓] 공연 전날 월렛을 열어 주세요', country: '82' }], showMessageList: true });
    const auth = calls[0]!.init.headers.Authorization ?? calls[0]!.init.headers.authorization ?? '';
    const m = /^HMAC-SHA256 apiKey=([^,]+), date=([^,]+), salt=([^,]+), signature=([0-9a-f]+)$/.exec(auth);
    expect(m).not.toBeNull();
    if (!m) return;
    expect(m[1]).toBe('test-api-key');
    expect(Date.parse(m[2]!)).toBe(now);
    expect(m[4]).toBe(createHmac('sha256', 'test-api-secret').update(`${m[2]}${m[3]}`).digest('hex'));
    expect(r.providerMessageId).toBe('solapi-1');
  });

  test('GAT-250 B5 Solapi 오류는 400 영구, 401~404·429·5xx·연결 실패는 재시도, 시간 초과·끊김·300·418은 결과 모름이고 Retry-After·비밀을 지킨다', async () => {
    expect(existsSync(solapiPath)).toBe(true);
    if (!existsSync(solapiPath)) return;
    const { SolapiSmsTransport } = await loadSolapi();
    if (typeof SolapiSmsTransport !== 'function') return;

    const base: Omit<SolapiOptions, 'fetch'> = { apiKey: 'test-api-key', apiSecret: 'test-api-secret', senderNumber: '01012345678' };
    for (const [status, kind] of [[400, 'PERMANENT'], [401, 'RETRYABLE'], [403, 'RETRYABLE'], [404, 'RETRYABLE'], [409, 'RETRYABLE'], [429, 'RETRYABLE'], [500, 'RETRYABLE'], [503, 'RETRYABLE'], [300, 'UNKNOWN'], [418, 'UNKNOWN']] as const) {
      const t = new SolapiSmsTransport({ ...base, fetch: async () => jsonStatus(status) });
      await expect(t.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' })).rejects.toMatchObject({ name: 'SmsTransportError', kind });
    }
    const limited = new SolapiSmsTransport({ ...base, fetch: async () => jsonStatus(429, { 'retry-after': '300' }) });
    await expect(limited.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' })).rejects.toMatchObject({ retryAfterMs: 300_000 });
    const short = new SolapiSmsTransport({ ...base, fetch: async () => jsonStatus(429, { 'retry-after': '10' }) });
    await expect(short.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' })).rejects.toMatchObject({ retryAfterMs: 10_000 });
    // Solapi 429는 x-retry-after(초, 소수)를 준다
    const vendor = new SolapiSmsTransport({ ...base, fetch: async () => jsonStatus(429, { 'x-retry-after': '4.554' }) });
    await expect(vendor.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' })).rejects.toMatchObject({ retryAfterMs: 4_554 });
    for (const [failure, kind] of [
      [new DOMException('timeout', 'TimeoutError'), 'UNKNOWN'],
      [new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) }), 'UNKNOWN'],
      [new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) }), 'RETRYABLE'],
      [new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) }), 'RETRYABLE'],
    ] as const) {
      const t = new SolapiSmsTransport({ ...base, fetch: async () => { throw failure; } });
      await expect(t.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' })).rejects.toMatchObject({ kind });
    }
    const broken = new SolapiSmsTransport({ ...base, fetch: async () => ({ status: 200, text: async () => 'not-json' }) });
    await expect(broken.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' })).rejects.toMatchObject({ kind: 'UNKNOWN' });

    const logs: Record<string, unknown>[] = [];
    const leaky = new SolapiSmsTransport({
      ...base,
      log: (line) => logs.push(line),
      fetch: async () => { throw new Error('Authorization: HMAC-SHA256 apiKey=test-api-key, signature=test-api-secret'); },
    });
    const err = await leaky.send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' }).catch((e: unknown) => e);
    expect(String(err)).not.toContain('test-api-secret');
    expect(String(err)).not.toContain('test-api-key');
    expect(JSON.stringify(logs)).not.toContain('test-api-secret');
    expect(new SmsTransportError('RETRYABLE', 'x', 503).status).toBe(503);
  });

  test('GAT-250 B5-b HTTP 200이어도 failedMessageList에 있거나 2000·3000·4000이 아닌 코드면 보내지 않은 것이다', async () => {
    const { SolapiSmsTransport } = await loadSolapi();
    if (typeof SolapiSmsTransport !== 'function') throw new Error('SolapiSmsTransport가 없다');
    const base: Omit<SolapiOptions, 'fetch'> = { apiKey: 'test-api-key', apiSecret: 'test-api-secret', senderNumber: '01012345678' };
    const sendWith = (answer: unknown) => new SolapiSmsTransport({ ...base, fetch: async () => jsonOk(answer) }).send({ to: '01099998888', body: '[피켓] x', messageKey: 'k' });

    // 공식 응답 예: 등록하지 않은 발신번호는 200과 함께 실패 목록에 온다
    await expect(sendWith({ failedMessageList: [{ messageId: 'm-1', statusCode: '1062', statusMessage: '발신번호 미등록' }], messageList: [] })).rejects.toMatchObject({ kind: 'PERMANENT', message: 'solapi-message-failed:1062' });
    // 코드가 없는 실패 줄도 성공으로 세지 않는다
    await expect(sendWith({ failedMessageList: [{ messageId: 'm-2' }] })).rejects.toMatchObject({ kind: 'PERMANENT' });
    // 2xxx라도 2000만 접수다(2254 플랫폼 스팸 처리)
    await expect(sendWith({ failedMessageList: [], messageList: [{ messageId: 'm-3', statusCode: '2254' }] })).rejects.toMatchObject({ kind: 'PERMANENT', message: 'solapi-message-failed:2254' });
    // 잔액 부족은 보내지 않은 것이 확실하고 충전하면 풀린다. 다시 보낼 실패이고 잔액 갈래를 싣는다
    for (const statusCode of ['1030', '2025', '2230']) {
      await expect(sendWith({ failedMessageList: [{ messageId: 'm-4', statusCode }], messageList: [] }), statusCode).rejects.toMatchObject({ kind: 'RETRYABLE', providerReject: 'balance' });
    }
    for (const statusCode of ['2000', '3000', '4000']) {
      await expect(sendWith({ failedMessageList: [], messageList: [{ messageId: `ok-${statusCode}`, statusCode }] })).resolves.toMatchObject({ providerMessageId: `ok-${statusCode}` });
    }
  });

  test('GAT-250 B6 알림톡은 pfId·템플릿 ID·허용 변수만 싣고 템플릿이 없으면 영구 실패다', async () => {
    expect(existsSync(solapiPath)).toBe(true);
    if (!existsSync(solapiPath)) return;
    const { SolapiSmsTransport } = await loadSolapi();
    if (typeof SolapiSmsTransport !== 'function') return;

    const bodies: Record<string, unknown>[] = [];
    let calls = 0;
    const t = new SolapiSmsTransport({
      apiKey: 'k',
      apiSecret: 's',
      senderNumber: '01012345678',
      alimtalk: { pfId: 'pf-test', templates: { REFUNDED: 'tpl-refund' } },
      fetch: async (_url, init) => { calls += 1; bodies.push(JSON.parse(init.body) as Record<string, unknown>); return jsonOk({ messageId: 'kakao-1' }); },
    });
    const r = await t.send({
      to: '01099998888',
      body: '[피켓] 환급 안내',
      messageKey: 'REFUNDED:o:a:ALIMTALK',
      kind: 'REFUNDED',
      templateVariables: { orderNo: '1234' },
    });
    const message = (bodies[0]!.messages as Record<string, unknown>[])[0]!;
    expect(message.to).toBe('01099998888');
    expect(message.from).toBe('01012345678');
    expect(message.country).toBe('82');
    expect(message.kakaoOptions).toEqual({ pfId: 'pf-test', templateId: 'tpl-refund', variables: { '#{orderNo}': '1234' }, disableSms: false });
    // 알림톡에 text를 함께 넣으면 Solapi가 발송을 거절한다(공식 예제, notify §18)
    expect(message).not.toHaveProperty('text');
    expect(r.providerMessageId).toBe('kakao-1');

    await expect(t.send({ to: '01099998888', body: '[피켓] x', messageKey: 'AD:o:a:ALIMTALK', kind: 'AD' })).rejects.toMatchObject({ kind: 'PERMANENT', message: /template/ });
    expect(calls).toBe(1);
  });
});
