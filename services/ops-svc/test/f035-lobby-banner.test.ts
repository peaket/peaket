// F-03-5-close 명령 7(대기실 공지 배너) 조립·고정·보내기 재현(OPS-410, 계획 docs/review/plans/F-03-5-close.md §4.1·§4.3·§5 T19·T21).
// 정본 값(단언은 여기서 적는다. 코드 상수를 가져오지 않는다):
// - 명령 7은 operator 이상 1인, 받는 쪽은 제어 gRPC queue-svc 하나(control-tower §3 7행·'직접 제어 채널' 행), 범위는 회차 ID 또는 PLATFORM
// - 승인된 템플릿만 받는다(ADR-0365 결정 2 '바꿈'). 접수 때 승인된 판의 ko 문구를 params.banner에 고정하고(감독 결정 1 (가)),
//   탭·줄바꿈·CR 묶음은 공백 하나, 앞뒤 공백 없음, 받는 쪽 상한 500 코드 포인트(ADR-0365 결정 2 표 7행 '1~500자 [가정]')를 넘으면 422 detail templateId
// - 요청 params에 banner 키가 있으면 값과 상관없이 422 invalid-command detail banner(서버가 채우는 칸), 명령이 남지 않는다
// - 바라는 상태는 정확히 {"banner": 고정한 글}, 되돌림은 {"banner": null}. 재시도도 고정한 글을 보낸다(계획 §4.1 '보내기 규칙')
// - 걸린 템플릿 고치기(openapi updateOpsNoticeTemplate '지금 명령 7로 대기실에 걸린 템플릿은 고칠 수 없다(409)'): 그 템플릿을 쓴 명령 7이
//   APPROVED·DISPATCHED·ACKED·SUCCEEDED·REVERT_PENDING이면 409 notification-template-invalid-state, REVERTED·FAILED 등만 남으면 200(감독 결정 2)
// 조립(계획 §4.3): 메모리 AppModule에 템플릿 재인증 대역·명령 재인증 대역·제어 보내기(ControlFanout)만 넘긴다. 템플릿 저장소는 T19 ⑥ 말고는 넘기지 않는다
// (기본 조립이 템플릿 모듈과 명령 모듈에 같은 저장소를 쓰는지 본다). 가짜는 경계 셋뿐이다: 제어 gRPC 보내기(ControlTransport 포트),
// 받는 곳 찾기(ControlTargets 포트), 재인증 확인. 템플릿 검사·고정·바라는 상태 만들기는 진짜 코드가 돈다.
// 구현 전 트리(38ede3934)에서는 명령 7 만들기·미리보기가 422 detail templateId라 모두 실패한다(계획 '실패 확인').
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock, ProblemError } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { UnavailableAdminIdentity } from '../src/modules/admin-accounts/index.js';
import { ControlFanout, type ControlTargets, type ControlTransport, MemoryControlDeliveries } from '../src/modules/commands/index.js';
import { MemoryNoticeTemplateStore, type NoticeTemplateRecord, type NoticeTemplateReauth } from '../src/modules/notice-templates/index.js';
import { fakeReauth, tokenFor } from './event-cancellation-fixtures.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-04T01:00:00.000Z');
const PROBLEM = 'https://peaket.example/problems/';
/** 받는 쪽 상한(ADR-0365 결정 2 표 7행 '1~500자 [가정]', 계획 §4.1) */
const BANNER_MAX_CODE_POINTS = 500;
type ControlRequest = Parameters<ControlTransport['apply']>[2];
type Headers = Record<string, string>;
type Res = { readonly statusCode: number; readonly payload: string };

interface CommandView {
  readonly commandId: string;
  readonly state: string;
  readonly params?: Record<string, unknown>;
  readonly lastError?: string | null;
}
interface TemplateView {
  readonly templateId: string;
  readonly status: string;
  readonly version: number;
  readonly texts: Record<string, string>;
}

/** 템플릿 승인 재인증 대역(notice-templates.http.test.ts와 같은 꼴): 토큰 값이 그 계정 ID면 패스키를 거친 재인증이다 */
const templateReauth: NoticeTemplateReauth = {
  async verify(token) {
    if (!token) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: token, factors: ['passkey'] };
  },
};

interface Harness {
  readonly identity: FakeIdentity;
  readonly operator: Headers;
  readonly commander: Headers;
  /** 받는 쪽에 보낸 제어 요청(보낸 차례대로) */
  readonly sent: { readonly service: string; readonly req: ControlRequest }[];
  /** false면 받는 쪽이 판을 올리지 않는다(ack 없음 → 시한 뒤 FAILED) */
  ack: boolean;
  post(url: string, who: Headers, body: unknown): Promise<Res>;
  patch(url: string, who: Headers, body: unknown, ifMatch: string): Promise<Res>;
  get(url: string, who: Headers): Promise<Res>;
}

const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
});

/** 메모리 조립 하나(계획 §4.3). store를 주면 그 템플릿 저장소를 넘긴다(T19 ⑥만) */
async function harness(o: { store?: MemoryNoticeTemplateStore } = {}): Promise<Harness> {
  const clock = fakeClock({ now: NOW });
  const identity = new FakeIdentity();
  const sent: Harness['sent'][number][] = [];
  const h: { ack: boolean } = { ack: true };
  const targets: ControlTargets = { resolve: async (service: string) => [`10.7.0.1:${service.length}`] };
  const transport: ControlTransport = {
    apply: async (service: string, _address: string, req: ControlRequest) => {
      sent.push({ service, req });
      return { appliedVersion: h.ack ? req.version : req.version - 1, podName: `${service}-0` };
    },
  };
  const fanout = new ControlFanout({ targets, transport, deliveries: new MemoryControlDeliveries(), clock, sleep: async (ms: number) => clock.advance(ms) });
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({
      memory: true,
      nowMs: NOW,
      noticeTemplates: { reauth: templateReauth, ...(o.store ? { store: o.store } : {}) },
      adminAccounts: { identity: new UnavailableAdminIdentity(), reauth: fakeReauth() },
      commandExtras: { control: { fanout, clock } },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  const withReauth = (who: Headers): Headers => ({ ...who, 'x-reauth-token': tokenFor(who['x-user-id']!, { act: 'OPS_COMMAND' }) });
  const idem = (url: string): Headers => (url === '/v1/ops/commands' || url === '/v1/ops/notice-templates' ? { 'idempotency-key': randomUUID() } : {});
  return Object.assign(h, {
    identity,
    operator: identity.ops('operator'),
    commander: identity.ops('commander'),
    sent,
    post: (url: string, who: Headers, body: unknown) =>
      svc.http.inject({
        method: 'POST',
        url,
        headers: { ...(url.startsWith('/v1/ops/command') ? withReauth(who) : who), ...idem(url), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      }),
    patch: (url: string, who: Headers, body: unknown, ifMatch: string) =>
      svc.http.inject({ method: 'PATCH', url, headers: { ...who, 'if-match': ifMatch, 'content-type': 'application/json' }, payload: JSON.stringify(body) }),
    get: (url: string, who: Headers) => svc.http.inject({ method: 'GET', url, headers: who }),
  });
}

const json = <T = Record<string, unknown>>(r: Res): T => JSON.parse(r.payload) as T;
const problemOf = (r: Res) => {
  const p = json<{ type?: string; detail?: string }>(r);
  return { status: r.statusCode, type: String(p.type ?? '').replace(PROBLEM, ''), detail: p.detail };
};
const TEXTS = (ko: string) => ({ ko, en: 'Entry is delayed due to heavy traffic', ja: '混雑のため入場が遅れています', zh: '由于访问量大，入场延迟' });

/** operator가 만들고 commander가 재인증해 승인한다(REST). 승인 뒤 판을 돌려준다 */
async function approvedTemplate(h: Harness, templateId: string, ko: string): Promise<TemplateView> {
  const created = await h.post('/v1/ops/notice-templates', h.operator, { templateId, title: `공지 ${templateId}`, texts: TEXTS(ko) });
  expect(created.statusCode, created.payload).toBe(201);
  return approve(h, json<TemplateView>(created));
}
async function approve(h: Harness, t: TemplateView): Promise<TemplateView> {
  const r = await h.post(`/v1/ops/notice-templates/${t.templateId}/approvals`, { ...h.commander, 'x-reauth-token': h.commander['x-user-id']!, 'if-match': `"${t.version}"` }, undefined);
  expect(r.statusCode, r.payload).toBe(200);
  const out = json<TemplateView>(r);
  expect(out.status).toBe('APPROVED');
  return out;
}
const lobby = (params: Record<string, unknown>, reason = '접속이 몰려 대기실 공지를 띄웁니다') => ({ type: 'LOBBY_BANNER', reason, params });
const detail = async (h: Harness, id: string) => {
  const r = await h.get(`/v1/ops/commands/${id}`, h.operator);
  expect(r.statusCode, r.payload).toBe(200);
  return json<CommandView>(r);
};
const waitState = async (h: Harness, id: string, state: string) => {
  await expect.poll(async () => (await detail(h, id)).state, { timeout: 5_000, interval: 20 }).toBe(state);
};
/** 명령 7을 만들고 201을 확인한 뒤 받는 쪽 ack(ACKED)까지 기다린다 */
async function bannerUp(h: Harness, params: Record<string, unknown>): Promise<string> {
  const r = await h.post('/v1/ops/commands', h.operator, lobby(params));
  expect(r.statusCode, r.payload).toBe(201);
  const id = json<CommandView>(r).commandId;
  await waitState(h, id, 'ACKED');
  return id;
}
async function revert(h: Harness, id: string): Promise<void> {
  const r = await h.post(`/v1/ops/commands/${id}/reversions`, h.operator, { reason: '공지를 내립니다' });
  expect(r.statusCode, r.payload).toBe(200);
  await waitState(h, id, 'REVERTED');
}
const lobbyCount = async (h: Harness) => json<{ items: unknown[] }>(await h.get('/v1/ops/commands?type=LOBBY_BANNER&limit=100', h.operator)).items.length;
const templateOf = async (h: Harness, templateId: string) =>
  json<{ items: TemplateView[] }>(await h.get('/v1/ops/notice-templates?limit=100', h.operator)).items.find((t) => t.templateId === templateId);
/** 받는 쪽 queue-svc에 보낸 요청과 그 바라는 상태(읽은 값) */
const queueSends = (h: Harness) => h.sent.filter((s) => s.service === 'queue-svc').map((s) => ({ ...s.req, state: JSON.parse(s.req.desiredStateJson) as unknown }));

describe('F-03-5 T19 명령 7은 승인 템플릿의 ko 문구를 고정해 queue-svc에 보낸다 (OPS-410)', () => {
  test('F-03-5 T19 ① OPS-410 기본 메모리 조립에서 승인한 템플릿으로 명령 7을 만들면 201이고 미리보기도 200이다', async () => {
    // 템플릿 저장소를 넘기지 않는다: 템플릿 모듈과 명령 모듈이 같은 저장소를 보지 않으면 422다(자주 놓친 결함 ①)
    const h = await harness();
    const t = await approvedTemplate(h, 'entry-delay', '접속이 많아 입장이 늦어지고 있습니다');
    const body = lobby({ eventId: randomUUID(), templateId: t.templateId });

    const preview = await h.post('/v1/ops/command-dry-runs', h.operator, body);
    expect(preview.statusCode, preview.payload).toBe(200);
    // 명령 7은 1인 승인이고 위험 명령(2인·명령 3·11)이 아니라 재인증이 없다(control-tower §3 7행, openapi createOpsCommand)
    expect(json(preview)).toMatchObject({ approvalMode: 'ONE', reauthRequired: false });

    const created = await h.post('/v1/ops/commands', h.operator, body);
    expect(created.statusCode, created.payload).toBe(201);
    const { commandId } = json<CommandView>(created);
    const list = json<{ items: { commandId: string; type: string }[] }>(await h.get('/v1/ops/commands?type=LOBBY_BANNER&limit=100', h.operator));
    expect(list.items.map((c) => [c.commandId, c.type])).toEqual([[commandId, 'LOBBY_BANNER']]);
  });

  test('F-03-5 T19 ② OPS-410 명령 7은 승인한 ko 문구를 params.banner에 고정하고 queue-svc에 정확히 {"banner": 글}을 보내며 되돌리면 null을 보낸다', async () => {
    const h = await harness();
    const ko = '접속이 몰려 입장이 평소보다 늦어지고 있습니다';
    const t = await approvedTemplate(h, 'surge-notice', ko);
    const eventId = randomUUID();

    const id = await bannerUp(h, { eventId, templateId: t.templateId });
    expect((await detail(h, id)).params).toEqual({ eventId, templateId: 'surge-notice', banner: ko });

    // 받는 쪽은 queue-svc 하나다(명령 7의 purchase-svc 몫은 설정 사건이라 이 길이 아니다)
    expect(h.sent.map((s) => s.service)).toEqual(['queue-svc']);
    const [apply] = queueSends(h);
    expect(apply).toMatchObject({ commandId: id, scope: eventId, kind: 'CONTROL_KIND_LOBBY_BANNER' });
    expect(apply!.desiredStateJson).toBe(JSON.stringify({ banner: ko }));
    expect(apply!.state).toStrictEqual({ banner: ko });
    expect(apply!.desiredStateJson, '템플릿 ID 글이 공지 칸에 실리면 안 된다').not.toContain('surge-notice');

    await revert(h, id);
    const sends = queueSends(h);
    expect(sends).toHaveLength(2);
    expect(sends[1]).toMatchObject({ commandId: id, scope: eventId, kind: 'CONTROL_KIND_LOBBY_BANNER' });
    expect(sends[1]!.state).toStrictEqual({ banner: null });
    // 같은 명령 ID·판으로 다시 보내면 받는 쪽은 같은 결과로 본다(control-tower §2 직접 제어 채널 '멱등'). 되돌림은 새 판이어야 받는 쪽이 지운다
    expect(sends[1]!.version).toBeGreaterThan(sends[0]!.version);
  });

  test('C-T80 ② 시각만 골라 보내면 서버가 네 언어 문장을 채워 고정하고, 배너와 함께 보낸다', async () => {
    const h = await harness();
    const ko = '시스템을 확인하느라 입장을 잠시 멈췄습니다';
    const t = await approvedTemplate(h, 'pause-notice', ko);
    const eventId = randomUUID();
    const atMs = Math.ceil((NOW + 20 * 60_000) / 300_000) * 300_000;
    const nextNoticeAt = new Date(atMs).toISOString();
    const hhmm = new Date(atMs + 9 * 3_600_000).toISOString().slice(11, 16);

    const id = await bannerUp(h, { eventId, templateId: t.templateId, nextNoticeAt });
    const { nextNotice } = (await detail(h, id)).params as { nextNotice: { atMs: number; texts: Record<string, string> } };
    expect(nextNotice.atMs).toBe(atMs);
    expect(Object.keys(nextNotice.texts).sort()).toEqual(['en', 'ja', 'ko', 'zh']);
    for (const text of Object.values(nextNotice.texts)) expect(text).toContain(hhmm);
    // 다시 시작하는 시각으로 읽히면 안 된다
    expect(nextNotice.texts.ko).toContain('다시 시작하는 시각이 아닙니다');
    expect(nextNotice.texts.en).toContain('not a restart time');
    expect(queueSends(h)[0]!.state).toStrictEqual({ banner: ko, nextNotice });
  });

  test('C-T80 ④ 지났거나, 3시간보다 멀거나, 5분 단위가 아닌 시각과, 직접 쓴 문장은 422이고 명령이 남지 않는다', async () => {
    const h = await harness();
    const t = await approvedTemplate(h, 'pause-notice', '잠시 멈췄습니다');
    const params = { eventId: randomUUID(), templateId: t.templateId };
    const step = 300_000;
    const later = (Math.floor(NOW / step) + 1) * step;
    for (const atMs of [later - step, later + 4 * 3_600_000, later + 60_000]) {
      const r = await h.post('/v1/ops/commands', h.operator, lobby({ ...params, nextNoticeAt: new Date(atMs).toISOString() }));
      expect(problemOf(r), new Date(atMs).toISOString()).toEqual({ status: 422, type: 'invalid-command', detail: 'nextNoticeAt' });
    }
    expect(problemOf(await h.post('/v1/ops/commands', h.operator, lobby({ ...params, nextNoticeAt: '곧' })))).toMatchObject({ detail: 'nextNoticeAt' });
    const written = await h.post('/v1/ops/commands', h.operator, lobby({ ...params, nextNotice: { atMs: later + step, texts: { ko: '20시에 다시 엽니다' } } }));
    expect(problemOf(written)).toEqual({ status: 422, type: 'invalid-command', detail: 'nextNotice' });
    expect(await lobbyCount(h)).toBe(0);
  });

  test('F-03-5 T19 ③ OPS-410 승인 뒤 고쳐 검토 중이 된 템플릿으로는 새 명령 7을 만들지 못한다', async () => {
    const h = await harness();
    const ko = '입장 확인이 늦어지고 있습니다';
    const t = await approvedTemplate(h, 'gate-delay', ko);
    const eventId = randomUUID();
    const first = await bannerUp(h, { eventId, templateId: t.templateId });
    await revert(h, first);

    const edited = await h.patch(`/v1/ops/notice-templates/${t.templateId}`, h.operator, { texts: TEXTS('입장 확인이 곧 다시 열립니다') }, `"${t.version}"`);
    expect(edited.statusCode, edited.payload).toBe(200);
    expect(json<TemplateView>(edited).status).toBe('IN_REVIEW');

    const again = await h.post('/v1/ops/commands', h.operator, lobby({ eventId, templateId: t.templateId }));
    expect(problemOf(again)).toEqual({ status: 422, type: 'invalid-command', detail: 'templateId' });
    expect(await lobbyCount(h), '거절했는데 명령이 늘었다').toBe(1);
    // 먼저 접수한 명령의 글은 접수 때 고정한 그대로다(템플릿을 고쳐도 바뀌지 않는다)
    expect((await detail(h, first)).params?.banner).toBe(ko);
  });

  test('F-03-5 T19 ④ OPS-410 요청 params에 banner를 실으면 422이고 명령이 남지 않는다', async () => {
    const h = await harness();
    const ko = '대기실 공지를 확인해 주세요';
    const t = await approvedTemplate(h, 'check-notice', ko);
    const eventId = randomUUID();
    // 값과 상관없이 거절한다: 아무 글, 승인 문구와 같은 글, 빈 글, null
    for (const banner of ['운영자가 마음대로 쓴 공지', ko, '', null]) {
      const r = await h.post('/v1/ops/commands', h.operator, lobby({ eventId, templateId: t.templateId, banner }));
      expect(problemOf(r), `banner=${JSON.stringify(banner)}`).toEqual({ status: 422, type: 'invalid-command', detail: 'banner' });
    }
    expect(await lobbyCount(h)).toBe(0);
    expect(h.sent).toEqual([]);
    const preview = await h.post('/v1/ops/command-dry-runs', h.operator, lobby({ eventId, templateId: t.templateId, banner: ko }));
    expect(problemOf(preview)).toEqual({ status: 422, type: 'invalid-command', detail: 'banner' });
  });

  test('F-03-5 T19 ⑤ OPS-410 회차 없는 명령 7은 PLATFORM 범위로 같은 글을 보낸다', async () => {
    const h = await harness();
    const ko = '전체 공연의 입장이 잠시 늦어집니다';
    const t = await approvedTemplate(h, 'platform-delay', ko);

    const id = await bannerUp(h, { templateId: t.templateId });
    expect((await detail(h, id)).params).toEqual({ templateId: 'platform-delay', banner: ko });
    const [apply] = queueSends(h);
    expect(apply).toMatchObject({ commandId: id, scope: 'PLATFORM', kind: 'CONTROL_KIND_LOBBY_BANNER' });
    expect(apply!.desiredStateJson).toBe(JSON.stringify({ banner: ko }));
  });

  test('F-03-5 T19 ⑥ OPS-410 줄바꿈·탭이 든 승인 문구는 공백 하나로 바뀌어 실리고, 받는 쪽 상한을 넘는 문구는 422다', async () => {
    const store = new MemoryNoticeTemplateStore();
    const h = await harness({ store });

    // 템플릿 정규화는 탭·줄바꿈·CR을 남긴다. 받는 쪽은 제어 문자를 받지 않으므로 묶음마다 공백 하나로 바꿔 싣는다
    const t = await approvedTemplate(h, 'multi-line', '첫 줄\r\n\t둘째\t줄');
    expect(t.texts.ko, '전제: 승인한 문구에 줄바꿈·탭이 남아 있다').toBe('첫 줄\r\n\t둘째\t줄');
    const id = await bannerUp(h, { eventId: randomUUID(), templateId: t.templateId });
    expect((await detail(h, id)).params?.banner).toBe('첫 줄 둘째 줄');
    expect(queueSends(h)[0]!.desiredStateJson).toBe(JSON.stringify({ banner: '첫 줄 둘째 줄' }));

    // 상한(500 코드 포인트) 경계. REST의 템플릿 문구는 UTF-16 120자까지라 이 길이를 만들 수 없어(계약 NoticeTemplateTextsInput maxLength 120),
    // 저장소 포트로 승인된 행을 넣는다(DB에 이미 있는 행과 같은 처지). 글자(grapheme)는 120자 안이고 NFC로 합쳐지지 않는 결합 부호 넷을 단다
    const unit = '가́̂̃̄';
    const at500 = unit.repeat(100);
    const at501 = `${at500}가`;
    for (const s of [at500, at501]) {
      expect(s.normalize('NFC'), '전제: NFC로 바뀌지 않는다').toBe(s);
      expect([...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)].length, '전제: 글자 수는 템플릿 상한 120 안').toBeLessThanOrEqual(120);
    }
    expect([[...at500].length, [...at501].length]).toEqual([BANNER_MAX_CODE_POINTS, BANNER_MAX_CODE_POINTS + 1]);
    await store.insert(approvedRecord('long-500', at500));
    await store.insert(approvedRecord('long-501', at501));

    const ok = await h.post('/v1/ops/commands', h.operator, lobby({ eventId: randomUUID(), templateId: 'long-500' }));
    expect(ok.statusCode, ok.payload).toBe(201);
    const okId = json<CommandView>(ok).commandId;
    expect((await detail(h, okId)).params?.banner).toBe(at500);
    const before = await lobbyCount(h);
    const overEvent = randomUUID();
    const over = await h.post('/v1/ops/commands', h.operator, lobby({ eventId: overEvent, templateId: 'long-501' }));
    expect(problemOf(over)).toEqual({ status: 422, type: 'invalid-command', detail: 'templateId' });
    const overPreview = await h.post('/v1/ops/command-dry-runs', h.operator, lobby({ eventId: overEvent, templateId: 'long-501' }));
    expect(problemOf(overPreview)).toEqual({ status: 422, type: 'invalid-command', detail: 'templateId' });
    expect(await lobbyCount(h)).toBe(before);
  });

  test('F-03-5 T19 ⑦ OPS-410 실패한 명령 7을 다시 보내면 템플릿을 고쳐 다시 승인한 뒤에도 접수 때 고정한 글을 보낸다', async () => {
    // 자주 놓친 결함 ④(보낼 때마다 템플릿을 다시 읽어 재시도 글이 바뀜). 받는 쪽이 ack하지 않아 시한 뒤 FAILED가 된다
    const h = await harness();
    h.ack = false;
    const first = '결제 확인이 늦어지고 있습니다';
    const t = await approvedTemplate(h, 'pay-delay', first);
    const eventId = randomUUID();
    const created = await h.post('/v1/ops/commands', h.operator, lobby({ eventId, templateId: t.templateId }));
    expect(created.statusCode, created.payload).toBe(201);
    const id = json<CommandView>(created).commandId;
    await waitState(h, id, 'FAILED');
    expect((await detail(h, id)).lastError).toBe('ack-timeout:queue-svc');

    // FAILED는 '걸린' 상태가 아니라 템플릿을 고칠 수 있다. 고쳐 다시 승인한다
    const edited = await h.patch(`/v1/ops/notice-templates/${t.templateId}`, h.operator, { texts: TEXTS('결제가 다시 정상입니다') }, `"${t.version}"`);
    expect(edited.statusCode, edited.payload).toBe(200);
    await approve(h, json<TemplateView>(edited));

    h.ack = true;
    const retried = await h.post(`/v1/ops/commands/${id}/retries`, h.operator, {});
    expect(retried.statusCode, retried.payload).toBe(200);
    await waitState(h, id, 'ACKED');
    const sends = queueSends(h);
    expect(sends.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sends.map((s) => s.desiredStateJson))).toEqual(new Set([JSON.stringify({ banner: first })]));
    expect((await detail(h, id)).params?.banner).toBe(first);
  });
});

describe('F-03-5 T21 명령 7로 걸린 템플릿은 고칠 수 없다 (OPS-410, openapi updateOpsNoticeTemplate 409)', () => {
  test('F-03-5 T21 ① OPS-410 명령 7로 걸린 템플릿은 고칠 수 없다(409)', async () => {
    const h = await harness();
    const t = await approvedTemplate(h, 'live-notice', '지금 대기실에 걸린 공지입니다');
    await bannerUp(h, { eventId: randomUUID(), templateId: t.templateId });

    const r = await h.patch(`/v1/ops/notice-templates/${t.templateId}`, h.operator, { title: '걸린 템플릿 제목 고치기' }, `"${t.version}"`);
    expect(problemOf(r)).toMatchObject({ status: 409, type: 'notification-template-invalid-state' });
    // 판이 오르지 않고 승인 상태 그대로다
    expect(await templateOf(h, t.templateId)).toMatchObject({ status: 'APPROVED', version: t.version, title: `공지 ${t.templateId}` });
  });

  test('F-03-5 T21 ② OPS-410 공지를 내린 뒤에는 그 템플릿을 고칠 수 있다', async () => {
    const h = await harness();
    const live = await approvedTemplate(h, 'live-two', '대기실에 걸 공지입니다');
    const other = await approvedTemplate(h, 'other-one', '다른 공지입니다');
    const id = await bannerUp(h, { eventId: randomUUID(), templateId: live.templateId });

    // 다른 템플릿은 걸린 공지가 있어도 처음부터 고칠 수 있다
    const otherEdit = await h.patch(`/v1/ops/notice-templates/${other.templateId}`, h.operator, { title: '다른 공지 고침' }, `"${other.version}"`);
    expect(otherEdit.statusCode, otherEdit.payload).toBe(200);
    expect(json<TemplateView>(otherEdit)).toMatchObject({ status: 'IN_REVIEW', version: other.version + 1 });

    await revert(h, id);
    const r = await h.patch(`/v1/ops/notice-templates/${live.templateId}`, h.operator, { title: '내린 공지 고침' }, `"${live.version}"`);
    expect(r.statusCode, r.payload).toBe(200);
    expect(json<TemplateView>(r)).toMatchObject({ status: 'IN_REVIEW', version: live.version + 1 });
  });
});

/** 저장소 포트로 넣는 승인된 템플릿 행(T19 ⑥ 상한 경계). 다른 세 언어는 짧은 글이다 */
function approvedRecord(templateId: string, ko: string): NoticeTemplateRecord {
  return {
    id: randomUUID(),
    templateId,
    title: `긴 공지 ${templateId}`,
    texts: TEXTS(ko),
    status: 'APPROVED',
    approvedBy: randomUUID(),
    approvedRole: 'commander',
    approvedAtMs: NOW,
    lastUsedAtMs: null,
    version: 2,
    createdBy: randomUUID(),
    createdByRole: 'operator',
    idempotencyKey: randomUUID(),
    requestHash: '0'.repeat(64),
    createdAtMs: NOW,
    updatedAtMs: NOW,
  } satisfies NoticeTemplateRecord;
}
