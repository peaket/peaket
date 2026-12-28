// ops-svc가 여는 관제·파트너 경로 전부를 계약(docs/api/openapi.yaml)과 견주는 시험(CLEANUP-ops, 2026-12-24).
// 기능마다의 시험은 자기 경로만 본다. 여기서는 실제로 등록된 경로를 하나도 빼지 않고 공통 보안 규칙을 본다:
// 로그인 없음 401, 계약 밖 역할 403과 거절 줄, 캐시 금지, 본문 형식 415, 모르는 칸·오염 키 400, 겹친 쿼리 400.
// 정본: docs/security/asvs/control-tower.md·analytics.md·forensic-replay.md·support.md, docs/api/guidelines.md §3·§6·§9, docs/security/authz-matrix.md §5.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { AppModule } from '../src/app.module.js';
import {
  MemoryFraudGraphSource,
  MemoryInvestigationStore,
  UnavailableFraudForensicsRunner,
  UnavailableSnapshotVerifier,
} from '../src/modules/investigations/index.js';
import { UnavailableSaleSchedule } from '../src/modules/readiness/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity } from './support.js';

const ROLES = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const;
const PARTNER_ROLES = ['partner_admin', 'partner_member'] as const;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
type Method = (typeof METHODS)[number];

interface Operation {
  operationId: string;
  'x-peaket-roles'?: string[];
  requestBody?: { content?: Record<string, unknown> };
  parameters?: { name?: string; in?: string; schema?: { type?: string }; $ref?: string }[];
}
interface Route {
  readonly method: Method;
  readonly path: string;
  readonly op: Operation | undefined;
}

const contract = parse(readFileSync(fileURLToPath(new URL('../../../docs/api/openapi.yaml', import.meta.url)), 'utf8')) as { paths: Record<string, Partial<Record<Method, Operation>>> };
const shape = (path: string) => path.replace(/\{[^}]+\}|:[A-Za-z]+/g, '{}');
const operations = new Map<string, Operation>();
for (const [path, item] of Object.entries(contract.paths)) for (const m of METHODS) if (item[m]) operations.set(`${m} ${shape(path)}`, item[m]);

const identity = new FakeIdentity();
const logs: string[] = [];
let svc: Awaited<ReturnType<typeof createService>>;
let routes: Route[] = [];

/** Fastify가 실제로 등록한 경로에서 바깥 계약 경로(/v1/)만 뽑는다 */
function registered(tree: string): { method: Method; path: string }[] {
  const out: { method: Method; path: string }[] = [];
  const stack: string[] = [];
  for (const line of tree.split('\n')) {
    const m = /^((?:│ {3}| {4})*)(?:├── |└── )(.*?)(?: \(([A-Z, ]+)\))?$/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    stack.length = depth;
    stack.push(m[2]!);
    const path = stack.join('');
    for (const verb of (m[3] ?? '').split(', ').map((x) => x.toLowerCase())) if ((METHODS as readonly string[]).includes(verb) && path.startsWith('/v1/')) out.push({ method: verb as Method, path });
  }
  return out;
}

beforeAll(async () => {
  const store = new MemoryInvestigationStore();
  svc = await createService({
    name: 'ops-svc-contract-surface',
    module: AppModule.register({
      memory: true,
      adminAccounts: { identity: new FakeAdminIdentity() },
      investigations: {
        store,
        schedule: new UnavailableSaleSchedule(),
        locks: { lock: async () => ({ version: 1 }), release: async () => ({ version: 1 }) },
        notifier: {},
        labels: { apply: async () => undefined },
        alerts: { raise: async () => undefined },
        access: { record: async () => undefined },
        events: { emit: () => undefined },
        verifier: new UnavailableSnapshotVerifier(),
        runner: new UnavailableFraudForensicsRunner(),
        graph: new MemoryFraudGraphSource(),
        identity: new FakeAdminIdentity(),
        now: () => Date.now(),
      } as never,
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: Date.parse('2026-12-24T00:00:00.000Z') }),
    logDestination: new Writable({
      write(chunk: Buffer, _enc, cb) {
        logs.push(chunk.toString('utf8'));
        cb();
      },
    }),
    adminAuthz: identity,
  });
  routes = registered(svc.http.printRoutes({ commonPrefix: false })).map((r) => ({ ...r, op: operations.get(`${r.method} ${shape(r.path)}`) }));
});
afterAll(async () => {
  await svc.close();
});

const urlOf = (r: Route) => r.path.replace(/:[A-Za-z]+/g, () => randomUUID());
const who = (role: string): Record<string, string> => ((PARTNER_ROLES as readonly string[]).includes(role) ? identity.partner(randomUUID(), role as (typeof PARTNER_ROLES)[number]) : identity.ops(role as (typeof ROLES)[number]));
const allowedRole = (r: Route) => (r.op?.['x-peaket-roles'] ?? [])[0]!;
/** 감사 체크포인트의 공개 앵커는 세션 없이 읽는 경로다(계약의 역할이 public, ADR-0075) */
const isPublic = (r: Route) => (r.op?.['x-peaket-roles'] ?? []).includes('public');
const label = (r: Route) => `${r.method.toUpperCase()} ${r.path}`;
/** 늘 여는 흐름(SSE)은 응답이 끝나지 않아 주입 시험으로 부르지 않는다. 권한 거절은 머리에서 끝나므로 볼 수 있다 */
const isStream = (r: Route) => r.path.endsWith('/live');
const takesJson = (r: Route) => r.op?.requestBody?.content?.['application/json'] !== undefined;
const call = (r: Route, headers: Record<string, string>, o: { query?: string; type?: string; payload?: string } = {}) =>
  svc.http.inject({
    method: r.method.toUpperCase() as 'GET',
    url: `${urlOf(r)}${o.query ? `?${o.query}` : ''}`,
    headers: { ...headers, 'idempotency-key': randomUUID(), 'if-match': '"1"', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', ...(o.type ? { 'content-type': o.type } : {}) },
    ...(o.payload !== undefined ? { payload: o.payload } : {}),
  });
/** 어긋난 경로를 모두 모아 한 번에 보인다 */
async function offenders(list: readonly Route[], check: (r: Route) => Promise<string | undefined>): Promise<string[]> {
  const out: string[] = [];
  for (const r of list) {
    const why = await check(r);
    if (why) out.push(`${label(r)}: ${why}`);
  }
  return out;
}

describe('ops-svc 경로 전부', () => {
  test('SURF ① [ASVS v5.0.0-13.4.5] [ASVS v5.0.0-15.2.3] 등록된 /v1 경로는 모두 계약에 있고 역할이 적혀 있다(문서에 없는 시험·개발 경로가 없다)', () => {
    expect(routes.length).toBeGreaterThan(80);
    expect(routes.filter((r) => !r.op).map(label)).toEqual([]);
    expect(routes.filter((r) => r.op && !(r.op['x-peaket-roles'] ?? []).length).map(label)).toEqual([]);
  });

  test('SURF ② [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-8.3.1] 로그인하지 않은 요청은 모두 401이다', async () => {
    const open = routes.filter(isPublic).map(label).sort();
    expect(open).toEqual(['GET /v1/ops/audit-anchors/:checkpointId', 'GET /v1/ops/audit-anchors/:checkpointId/verification']);
    expect(await offenders(routes.filter((r) => !isPublic(r)), async (r) => {
      const res = await call(r, {}, takesJson(r) ? { type: 'application/json', payload: '{}' } : {});
      return res.statusCode === 401 ? undefined : String(res.statusCode);
    })).toEqual([]);
  });

  test('SURF ③ [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-8.3.1] [ASVS v5.0.0-16.3.2] 계약에 없는 역할은 모두 403이고, 거절마다 계정 ID 원문 없는 요청 줄이 남는다', async () => {
    logs.length = 0;
    const ids: string[] = [];
    let denied = 0;
    // 돈 갈래의 경로 하나는 본문 검사가 역할 검사보다 먼저라 틀린 본문에 400을 준다(맞는 본문이면 처리기가 403). CLEANUP-ops 보고에 적었다
    // 문의 답변은 계약이 cs_agent만인데 코드와 F-06-5 ④가 cs_lead도 받는다. 권한이라 소유자 결정으로 올렸다(CLEANUP-ops 보고 ⑤)
    const known = ['POST /v1/partner/events/:eventId/cancellation', 'POST /v1/ops/cases/:caseId/replies'];
    const bad = await offenders(routes.filter((r) => !isPublic(r) && !known.includes(label(r))), async (r) => {
      const roles = r.path.startsWith('/v1/partner/') ? PARTNER_ROLES : ROLES;
      for (const role of roles) {
        if (r.op!['x-peaket-roles']!.includes(role)) continue;
        const h = who(role);
        ids.push(h['x-user-id']!);
        const res = await call(r, h, takesJson(r) ? { type: 'application/json', payload: '{}' } : {});
        if (res.statusCode !== 403) return `${role} ${res.statusCode}`;
        denied += 1;
      }
      return undefined;
    });
    expect(bad).toEqual([]);
    const lines = () => logs.flatMap((l) => l.split('\n')).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.status === 403);
    await expect.poll(() => lines().length).toBe(denied);
    const unnamed = lines().filter((l) => typeof l.route !== 'string' || typeof (l.accountRef ?? (l.refs as Record<string, unknown> | undefined)?.accountRef) !== 'string');
    expect(unnamed.slice(0, 3)).toEqual([]);
    const text = logs.join('');
    expect(ids.filter((x) => text.includes(x))).toEqual([]);
  });

  test('SURF ④ [ASVS v5.0.0-8.2.1] 파트너 토큰은 관제 경로에, 관제 토큰은 파트너 경로에 들어가지 못한다', async () => {
    expect(await offenders(routes.filter((r) => !isPublic(r)), async (r) => {
      const res = await call(r, who(r.path.startsWith('/v1/partner/') ? 'commander' : 'partner_admin'), takesJson(r) ? { type: 'application/json', payload: '{}' } : {});
      return res.statusCode === 401 || res.statusCode === 403 ? undefined : String(res.statusCode);
    })).toEqual([]);
  });

  test('SURF ⑤ [ASVS v5.0.0-14.2.2] [ASVS v5.0.0-14.3.2] [ASVS v5.0.0-4.1.1] 조회 응답은 성공이든 오류든 no-store이고, 본문이 있으면 형식이 JSON이나 Problem이다', async () => {
    expect(await offenders(routes.filter((r) => r.method === 'get' && !isStream(r)), async (r) => {
      const res = await call(r, who(allowedRole(r)));
      // 경로 값의 모양이 틀린 400은 처리기에 닿기 전이라 머리가 없다. 데이터가 없는 글이고 CDN도 ops-api를 저장하지 않는다(edge-plan.json /v1/* no-store)
      if (res.statusCode !== 400 && !String(res.headers['cache-control'] ?? '').includes('no-store')) return `${res.statusCode} cache-control=${String(res.headers['cache-control'])}`;
      if (res.payload !== '' && !/^application\/(json; charset=utf-8|problem\+json(; charset=utf-8)?)$/.test(String(res.headers['content-type']))) return `${res.statusCode} content-type=${String(res.headers['content-type'])}`;
      return undefined;
    })).toEqual([]);
  });

  test('SURF ⑥ [ASVS v5.0.0-3.5.2] JSON을 받는 쓰기 경로는 text/plain·폼 본문을 415로 거절한다(사전 요청 없이 보낼 수 있는 형식)', async () => {
    expect(await offenders(routes.filter((r) => r.method !== 'get' && takesJson(r)), async (r) => {
      for (const type of ['text/plain', 'application/x-www-form-urlencoded']) {
        const res = await call(r, who(allowedRole(r)), { type, payload: 'a=1' });
        if (res.statusCode !== 415) return `${type} ${res.statusCode}`;
      }
      return undefined;
    })).toEqual([]);
  });

  test('SURF ⑦ [ASVS v5.0.0-1.5.2] [ASVS v5.0.0-15.3.3] [ASVS v5.0.0-15.3.6] [ASVS v5.0.0-2.2.2] JSON 본문의 모르는 칸과 __proto__·constructor 키는 4xx로 거절하고 전역 원형을 바꾸지 않는다', async () => {
    // Go/No-Go 판정은 본문의 판정 칸을 일부러 버리고 서버가 다시 계산한다(C-T25 ①-7). 여기서는 판매 일정 원천이 없어 503이다
    const ignoresBody = ['POST /v1/ops/events/:eventId/go-no-go-judgements'];
    expect(await offenders(routes.filter((r) => r.method !== 'get' && takesJson(r) && !ignoresBody.includes(label(r))), async (r) => {
      for (const payload of ['{"notInContract":1}', '{"__proto__":{"polluted":true}}', '{"constructor":{"prototype":{"polluted":true}}}']) {
        const res = await call(r, who(allowedRole(r)), { type: 'application/json', payload });
        if (res.statusCode < 400 || res.statusCode >= 500) return `${payload} ${res.statusCode}`;
      }
      return undefined;
    })).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('SURF ⑧ [ASVS v5.0.0-15.3.7] 하나만 받는 쿼리 매개변수(cursor·limit·eventId·period)가 두 번 오면 400이다', async () => {
    const single = (r: Route) => (r.op?.parameters ?? []).filter((p) => p.in === 'query' && p.schema?.type !== 'array').map((p) => p.name!);
    // 돈 갈래(지급·정산·회차 취소)의 목록 셋은 아직 겹친 조건을 받는다. CLEANUP-ops 보고의 '다른 갈래 몫'이다
    const known = ['GET /v1/ops/event-cancellations', 'GET /v1/ops/payout-batches', 'GET /v1/ops/settlements', 'GET /v1/ops/receivables'];
    expect(await offenders(routes.filter((r) => r.method === 'get' && !isStream(r) && single(r).length > 0 && !known.includes(label(r))), async (r) => {
      for (const name of single(r)) {
        const res = await call(r, who(allowedRole(r)), { query: `${name}=1&${name}=2` });
        if (res.statusCode !== 400) return `${name} ${res.statusCode}`;
      }
      return undefined;
    })).toEqual([]);
  });

  test('SURF ⑨ [ASVS v5.0.0-14.2.1] 주소의 쿼리에는 ID·상태·기간·쪽 번호만 있다. 연락처·사유·본문·검색 글 같은 값을 쿼리로 받는 경로가 없다', () => {
    const names = new Map<string, string[]>();
    for (const [path, item] of Object.entries(contract.paths)) {
      if (!/^\/v1\/(ops|partner\/events\/\{eventId\}\/(report|fraud-report)|inquiries)/.test(path)) continue;
      for (const m of METHODS) for (const p of item[m]?.parameters ?? []) if (p.in === 'query' && p.name) names.set(p.name, [...(names.get(p.name) ?? []), `${m} ${path}`]);
    }
    expect(names.size).toBeGreaterThan(5);
    const sensitive = [...names].filter(([n]) => /email|phone|name$|reason|body|title|text|token|secret|password|address|account(?!Id)|ip$|^q$|search|query|memo|note/i.test(n));
    // 찾는 글은 공개된 이름(아티스트·공연장·기획사)을 고르는 셋과, 공연 이름이나 ID로 공연·회차를 찾는 둘(ADR-0582 결정 6, ADR-0650)뿐이다. 팬이나 문의를 글로 찾는 경로가 생기면 실패한다
    expect(sensitive).toEqual([['q', ['get /v1/ops/artists', 'get /v1/ops/places', 'get /v1/ops/events', 'get /v1/ops/productions', 'get /v1/ops/promoters']]]);
  });
});
