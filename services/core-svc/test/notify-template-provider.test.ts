// F-06-11 SCR-073 N-T36: Solapi v2 템플릿 제출·검수 요청·상태 확인 어댑터와 내부 gRPC.
// 대행사는 지역 HTTP 서버로만 흉내 낸다. 실제 Solapi·카카오에 아무것도 보내지 않는다.
// 정본: docs/features/notify.md §4.12.3·§18, docs/review/plans/F-06-11.md 4~5, ADR-0391 결정 5.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import {
  NotificationTemplateSubmissions,
  FakeSolapiTemplateTransport,
  SolapiTemplateHttpTransport,
  SolapiTemplateTransportError,
  TemplateProviderUnavailableError,
  UnavailableSolapiTemplateTransport,
  notificationTemplateHandlers,
  notificationTemplateServiceDefinition,
  solapiTemplateTransportFromEnv,
  type SolapiTemplateFetch,
  type SubmitTemplateInput,
} from '../src/modules/notify/index.js';
import { startGrpcServer } from '../src/grpc-server.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const TEMPLATE_CODE = 'PEAKET_BOOKING_CONFIRMED_KO_V1';
const CHANNEL = 'KA01PF-TEST';
const CONTENT = '[피켓] #{공연명} 예매가 확정되었습니다.\n#{회차일시}';

interface Call {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

const collect = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

/** Solapi 흉내 지역 서버. route가 undefined를 돌려주면 404다 */
async function solapiServer(route: (call: Call) => { status: number; body: unknown } | undefined): Promise<{ baseUrl: string; calls: Call[]; close: () => Promise<void> }> {
  const calls: Call[] = [];
  const server: Server = createServer(async (req, res: ServerResponse) => {
    const call: Call = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: await collect(req) };
    calls.push(call);
    const answer = route(call);
    if (!answer) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ errorMessage: 'not found' }));
      return;
    }
    res.writeHead(answer.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const close = () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  closers.push(close);
  return { baseUrl: `http://127.0.0.1:${port}`, calls, close };
}

const fetchAt: SolapiTemplateFetch = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), text: () => res.text() };
};

const input = (over: Partial<SubmitTemplateInput> = {}): SubmitTemplateInput => ({
  requestId: 'req-1',
  templateCode: TEMPLATE_CODE,
  channelId: CHANNEL,
  content: CONTENT,
  categoryCode: '003001',
  messageType: 'BA',
  emphasizeType: 'NONE',
  securityFlag: false,
  buttons: [{ type: 'WL', name: '마이 티켓 보기', linkMo: 'https://peaket.example/my/tickets', linkPc: 'https://peaket.example/my/tickets' }],
  contentSha256: 'a'.repeat(64),
  ...over,
});

const submissionsOf = (baseUrl: string) =>
  new NotificationTemplateSubmissions({
    transport: new SolapiTemplateHttpTransport({ apiKey: 'local-key', apiSecret: 'local-secret', channelId: CHANNEL, baseUrl, fetch: fetchAt, clock: () => NOW, log: () => undefined }),
    clock: { now: () => NOW },
    log: () => undefined,
  });

describe('F-06-11 N-T36 Solapi v2 템플릿 제공자', () => {
  test('N-T36 ⑧ 등록은 channelId·name·content·categoryCode·buttons·BA·NONE을 보내고 이어 검수 요청을 한 번 보낸다', async () => {
    const server = await solapiServer((call) => {
      if (call.method === 'POST' && call.path === '/kakao/v2/templates') {
        return { status: 201, body: { templateId: 'TP-1', name: TEMPLATE_CODE, status: 'PENDING' } };
      }
      if (call.method === 'PUT' && call.path === '/kakao/v2/templates/TP-1/inspection') {
        return { status: 200, body: { templateId: 'TP-1', name: TEMPLATE_CODE, status: 'INSPECTING' } };
      }
      return undefined;
    });
    const result = await submissionsOf(server.baseUrl).submit(input());
    expect(result).toEqual({ providerTemplateId: 'TP-1', providerStatus: 'INSPECTING', comments: null, inspectionRequested: true });

    expect(server.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /kakao/v2/templates', 'PUT /kakao/v2/templates/TP-1/inspection']);
    const registered = JSON.parse(server.calls[0]!.body) as Record<string, unknown>;
    expect(registered).toEqual({
      channelId: CHANNEL,
      name: TEMPLATE_CODE,
      content: CONTENT,
      categoryCode: '003001',
      messageType: 'BA',
      emphasizeType: 'NONE',
      securityFlag: false,
      buttons: [{ buttonType: 'WL', buttonName: '마이 티켓 보기', linkMo: 'https://peaket.example/my/tickets', linkPc: 'https://peaket.example/my/tickets' }],
    });
    expect(JSON.stringify(registered)).not.toContain('fallbackBody');
    expect(String(server.calls[0]!.headers.authorization)).toMatch(/^HMAC-SHA256 apiKey=local-key, date=.*, salt=.*, signature=[a-f0-9]{64}$/);
    // 카카오는 변수마다 예시 글이 있어야 승인한다. 검수 의견에 본문이 쓰는 변수의 예시를 붙인다
    const { comment } = JSON.parse(server.calls[1]!.body) as { comment: string };
    for (const [variable] of CONTENT.matchAll(/#\{[^}]+\}/g)) expect(comment).toContain(`${variable} = `);
  });

  test('N-T36 ⑧-b 실제 Solapi에는 예약 도메인·http 버튼을 등록하지 않고 장부를 반려로 바꾸지 않게 503으로 닫는다', async () => {
    const urls: string[] = [];
    const app = new NotificationTemplateSubmissions({
      transport: new SolapiTemplateHttpTransport({
        apiKey: 'k',
        apiSecret: 's',
        channelId: CHANNEL,
        publicOrigin: 'https://www.peaket.site',
        fetch: async (url) => {
          urls.push(url);
          return { status: 200, text: async () => JSON.stringify({ templateId: 'TP-1', name: TEMPLATE_CODE, status: 'INSPECTING' }) };
        },
        clock: () => NOW,
      }),
      clock: { now: () => NOW },
      log: () => undefined,
    });
    const button = (link: string) => [{ type: 'WL', name: '마이 티켓 보기', linkMo: link, linkPc: link }];
    for (const link of ['https://peaket.example/my/tickets', 'https://example.com/my/tickets', 'http://www.peaket.site/my/tickets', 'https://evil.peaket.site.kr/my/tickets', '']) {
      await expect(app.submit(input({ buttons: button(link) })), link).rejects.toBeInstanceOf(TemplateProviderUnavailableError);
    }
    await expect(app.submit(input({ content: `${CONTENT}\nhttps://bit.ly/x`, buttons: button('https://www.peaket.site/my/tickets') }))).rejects.toBeInstanceOf(TemplateProviderUnavailableError);
    expect(urls).toEqual([]);
    await expect(app.submit(input({ buttons: button('https://www.peaket.site/my/tickets') }))).resolves.toMatchObject({ providerTemplateId: 'TP-1' });
  });

  test('N-T36 ⑨ 등록만 되고 검수 요청이 실패하면 PENDING으로 두고 다음 호출은 검수 요청만 다시 한다', async () => {
    let inspections = 0;
    const server = await solapiServer((call) => {
      if (call.method === 'POST') return { status: 201, body: { templateId: 'TP-2', name: TEMPLATE_CODE, status: 'PENDING' } };
      if (call.method === 'PUT') {
        inspections += 1;
        return inspections === 1 ? { status: 500, body: { errorMessage: '잠시 뒤 다시' } } : { status: 200, body: { templateId: 'TP-2', name: TEMPLATE_CODE, status: 'INSPECTING' } };
      }
      if (call.method === 'GET') return { status: 200, body: { templateId: 'TP-2', name: TEMPLATE_CODE, status: 'PENDING' } };
      return undefined;
    });
    const app = submissionsOf(server.baseUrl);
    const first = await app.submit(input({ requestId: 'req-first' }));
    expect(first).toEqual({ providerTemplateId: 'TP-2', providerStatus: 'PENDING', comments: null, inspectionRequested: false });

    const retry = await app.submit(input({ requestId: 'req-retry', providerTemplateId: 'TP-2' }));
    expect(retry).toEqual({ providerTemplateId: 'TP-2', providerStatus: 'INSPECTING', comments: null, inspectionRequested: true });
    expect(server.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(server.calls.filter((c) => c.method === 'PUT')).toHaveLength(2);
  });

  test('N-T36 ⑩ 상태 조회는 APPROVED·REJECTED comments·삭제·휴면을 우리 상태로 옮긴다', async () => {
    let mode = 'REJECTED';
    const server = await solapiServer((call) => {
      if (call.method !== 'GET' || call.path !== '/kakao/v2/templates/TP-3') return undefined;
      if (mode === 'REJECTED') return { status: 200, body: { templateId: 'TP-3', status: 'REJECTED', comments: [{ content: '광고성 문구가 있습니다' }] } };
      if (mode === 'DELETED') return { status: 200, body: { templateId: 'TP-3', status: 'APPROVED', isDeleted: true } };
      if (mode === 'DORMANT') return { status: 200, body: { templateId: 'TP-3', status: 'APPROVED', dormant: true } };
      return { status: 200, body: { templateId: 'TP-3', status: 'APPROVED' } };
    });
    const app = submissionsOf(server.baseUrl);
    const statusOf = (id: string) => app.status({ requestId: 'r', providerTemplateId: id, templateCode: TEMPLATE_CODE, channelId: CHANNEL, content: CONTENT, contentSha256: 'a'.repeat(64) });

    expect(await statusOf('TP-3')).toEqual({ providerTemplateId: 'TP-3', providerStatus: 'REJECTED', comments: '광고성 문구가 있습니다' });
    mode = 'DELETED';
    expect(await statusOf('TP-3')).toEqual({ providerTemplateId: 'TP-3', providerStatus: 'DELETED', comments: null });
    mode = 'DORMANT';
    expect(await statusOf('TP-3')).toEqual({ providerTemplateId: 'TP-3', providerStatus: 'SUSPENDED', comments: null });
    mode = 'APPROVED';
    expect(await statusOf('TP-3')).toEqual({ providerTemplateId: 'TP-3', providerStatus: 'APPROVED', comments: null });

    // GET이 404면 지운 판이다
    const gone = await solapiServer(() => undefined);
    expect(await submissionsOf(gone.baseUrl).status({ requestId: 'r', providerTemplateId: 'TP-GONE', templateCode: TEMPLATE_CODE, channelId: CHANNEL, content: CONTENT, contentSha256: 'a'.repeat(64) })).toEqual({
      providerTemplateId: 'TP-GONE',
      providerStatus: 'DELETED',
      comments: null,
    });
  });

  test('N-T36 ⑪ 5xx·시간 초과는 UNKNOWN으로 두고 같은 이름·본문 목록으로 입양하며, 같은 request_id는 등록을 한 번만 한다', async () => {
    let posts = 0;
    let failPosts = true;
    const server = await solapiServer((call) => {
      if (call.method === 'POST') {
        posts += 1;
        return failPosts ? { status: 503, body: { errorMessage: 'temporarily unavailable' } } : { status: 201, body: { templateId: 'TP-NEW', status: 'PENDING' } };
      }
      if (call.method === 'GET' && call.path.startsWith('/kakao/v2/templates/?')) {
        return {
          status: 200,
          body: {
            templateList: [
              { templateId: 'TP-OLD', name: TEMPLATE_CODE, channelId: CHANNEL, content: CONTENT, categoryCode: '003001', status: 'INSPECTING', dateCreated: '2026-12-01T00:00:00.000Z' },
              { templateId: 'TP-ADOPT', name: TEMPLATE_CODE, channelId: CHANNEL, content: CONTENT, categoryCode: '003001', status: 'INSPECTING', dateCreated: '2026-12-02T02:00:00.000Z' },
            ],
            limit: 20,
          },
        };
      }
      return undefined;
    });
    const app = submissionsOf(server.baseUrl);
    const unknown = await app.submit(input({ requestId: 'req-unknown' }));
    expect(unknown).toEqual({ providerTemplateId: null, providerStatus: 'UNKNOWN', comments: null, inspectionRequested: false });
    const adopted = await app.status({ requestId: 'req-status', templateCode: TEMPLATE_CODE, channelId: CHANNEL, content: CONTENT, contentSha256: 'a'.repeat(64) });
    expect(adopted).toEqual({ providerTemplateId: 'TP-ADOPT', providerStatus: 'INSPECTING', comments: null });

    failPosts = false;
    const first = await app.submit(input({ requestId: 'req-same' }));
    const replay = await app.submit(input({ requestId: 'req-same' }));
    expect(replay).toEqual(first);
    expect(posts).toBe(2); // 503 한 번 + 같은 request_id의 실제 등록 한 번
  });

  test('N-T36 ⑫ 401은 제공자 불가로 닫고, 400은 반려 사유로 남긴다', async () => {
    const denied = await solapiServer(() => ({ status: 401, body: { errorMessage: 'invalid api key' } }));
    await expect(submissionsOf(denied.baseUrl).submit(input())).rejects.toBeInstanceOf(TemplateProviderUnavailableError);

    const rejected = await solapiServer((call) =>
      call.method === 'POST'
        ? { status: 400, body: { errorMessage: '금지 문구가 있습니다' } }
        : call.method === 'GET' && call.path.startsWith('/kakao/v2/templates/?')
          ? { status: 200, body: { templateList: [], limit: 20 } }
          : undefined,
    );
    expect(await submissionsOf(rejected.baseUrl).submit(input())).toEqual({
      providerTemplateId: null,
      providerStatus: 'REJECTED',
      comments: 'register: 금지 문구가 있습니다',
      inspectionRequested: false,
    });
  });

  test('N-T36 ⑰ 설정이 없으면 local은 가짜·운영은 닫힌 대역이고, 운영 주소는 PEAKET_SOLAPI_BASE_URL을 무시하고 api.solapi.com으로 고정한다', async () => {
    expect(solapiTemplateTransportFromEnv({ PEAKET_ENV: 'ci' })).toBeInstanceOf(FakeSolapiTemplateTransport);

    const closed = solapiTemplateTransportFromEnv({ PEAKET_ENV: 'prod' });
    expect(closed).toBeInstanceOf(UnavailableSolapiTemplateTransport);
    await expect(closed.register(input())).rejects.toBeInstanceOf(SolapiTemplateTransportError);

    const urls: string[] = [];
    const fixed = solapiTemplateTransportFromEnv(
      {
        PEAKET_ENV: 'prod',
        PEAKET_SOLAPI_API_KEY: 'prod-key',
        PEAKET_SOLAPI_API_SECRET: 'prod-secret',
        PEAKET_SOLAPI_CHANNEL_ID: CHANNEL,
        PEAKET_PUBLIC_ORIGIN: 'https://www.peaket.site',
        PEAKET_SOLAPI_BASE_URL: 'http://127.0.0.1:1',
      },
      {
        fetch: async (url) => {
          urls.push(url);
          return { status: 201, text: async () => JSON.stringify({ templateId: 'TP-PROD', status: 'PENDING' }) };
        },
      },
    );
    expect(fixed).toBeInstanceOf(SolapiTemplateHttpTransport);
    // 운영 주소에는 실제로 열리는 버튼만 등록한다(⑧-b)
    const link = 'https://www.peaket.site/my/tickets';
    expect(await fixed.register(input({ buttons: [{ type: 'WL', name: '마이 티켓 보기', linkMo: link, linkPc: link }] }))).toMatchObject({ templateId: 'TP-PROD', status: 'PENDING' });
    expect(urls).toEqual(['https://api.solapi.com/kakao/v2/templates']);
  });
});

describe('F-06-11 N-T36 내부 gRPC NotificationTemplateService', () => {
  type Message = Record<string, unknown>;
  type Callback = (e: grpc.ServiceError | null, v?: Message) => void;
  type Unary = (req: Message, md: grpc.Metadata, opts: grpc.CallOptions, cb: Callback) => void;

  const clientCtor = () => {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
    return (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { NotificationTemplateService: grpc.ServiceClientConstructor } } } }).peaket.core.v1.NotificationTemplateService;
  };

  test('N-T36 ⑬ 실제 포트로 제출·상태를 답하고 빈 요청은 INVALID_ARGUMENT, 내부 토큰이 없으면 UNAUTHENTICATED다', async () => {
    const solapi = await solapiServer((call) => {
      if (call.method === 'POST') return { status: 201, body: { templateId: 'TP-G1', status: 'PENDING' } };
      if (call.method === 'PUT') return { status: 200, body: { templateId: 'TP-G1', status: 'INSPECTING' } };
      if (call.method === 'GET') return { status: 200, body: { templateId: 'TP-G1', status: 'APPROVED' } };
      return undefined;
    });
    const server = await startGrpcServer({
      host: '127.0.0.1',
      port: 0,
      internal: { token: 'grpc-test-token', services: ['peaket.core.v1.NotificationTemplateService'] },
      services: [{ definition: notificationTemplateServiceDefinition(), handlers: notificationTemplateHandlers({ submissions: submissionsOf(solapi.baseUrl), log: () => undefined }) }],
    });
    closers.push(() => server.close());
    const client = new (clientCtor())(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as grpc.Client & { SubmitNotificationTemplate: Unary; GetNotificationTemplateStatus: Unary };
    closers.push(async () => client.close());

    const call = (method: 'SubmitNotificationTemplate' | 'GetNotificationTemplateStatus', req: Message, token: string | null = 'grpc-test-token') =>
      new Promise<Message>((resolve, reject) => {
        const md = new grpc.Metadata();
        if (token) md.set('x-peaket-internal-grpc-token', token);
        client[method](req, md, { deadline: Date.now() + 5_000 }, (e, v) => (e ? reject(e) : resolve(v!)));
      });

    const submitted = await call('SubmitNotificationTemplate', {
      request_id: 'grpc-1',
      template_code: TEMPLATE_CODE,
      channel_id: CHANNEL,
      content: CONTENT,
      category_code: '003001',
      message_type: 'BA',
      emphasize_type: 'NONE',
      security_flag: false,
      buttons: [{ button_type: 'WL', button_name: '마이 티켓 보기', link_mo: 'https://peaket.example/my/tickets', link_pc: 'https://peaket.example/my/tickets' }],
      content_sha256: 'a'.repeat(64),
    });
    expect(submitted).toMatchObject({ provider_template_id: 'TP-G1', provider_status: 'NOTIFICATION_TEMPLATE_PROVIDER_STATUS_INSPECTING', inspection_requested: true });

    expect(await call('GetNotificationTemplateStatus', { request_id: 'grpc-2', provider_template_id: 'TP-G1', template_code: TEMPLATE_CODE, channel_id: CHANNEL, content: CONTENT, content_sha256: 'a'.repeat(64) })).toMatchObject({
      provider_template_id: 'TP-G1',
      provider_status: 'NOTIFICATION_TEMPLATE_PROVIDER_STATUS_APPROVED',
    });

    await expect(call('SubmitNotificationTemplate', { template_code: TEMPLATE_CODE }, null)).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
    await expect(
      call('SubmitNotificationTemplate', { request_id: 'grpc-3', template_code: '', channel_id: CHANNEL, content: CONTENT, message_type: 'BA', emphasize_type: 'NONE' }),
    ).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
  });
});
