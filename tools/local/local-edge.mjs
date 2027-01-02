// 로컬 CDN 엣지 대역(local·ci 전용, ADR-0659). 명령 6 '몰릴 때 순번 나눠 주기'가 로컬에서도 끝까지 돌게 한다.
// 운영에서 쓰는 두 코드를 그대로 돌리고, 저장소(CloudFront KeyValueStore)만 메모리다. 다시 띄우면 켠 상태는 지워진다.
// - POST /2015-03-31/functions/{함수}/invocations: ops-svc가 부르는 쓰기 함수(services/edge-flag-writer의 mode 범위)
// - POST /viewer-request: 게이트웨이 대역이 진입 요청마다 묻는 엣지 함수(services/queue-svc/edge/entry-viewer-request.js)
//   본문 {method, uri, cookies: {이름: 값}, authorization?} → {forward: true, unsigned} 또는 {forward: false, status, headers, setCookies, body}
// - POST / (X-Amz-Target의 GetIPSet·UpdateIPSet): ops-svc가 읽고 바꾸는 차단 목록. 로컬에는 요청을 거르는 WAF가 없어 목록만 메모리에 둔다
// 실행: PEAKET_ENV=local PEAKET_ARRIVAL_COOKIE_KEY=<kid>:<키> PEAKET_WEB_ORIGIN=http://localhost:3000 node tools/local/local-edge.mjs [포트]
import crypto, { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const EDGE_FUNCTION = join(ROOT, 'services/queue-svc/edge/entry-viewer-request.js');
const WRITER_DIST = join(ROOT, 'services/edge-flag-writer/dist');
const INVOKE = /^\/2015-03-31\/functions\/[^/]+\/invocations$/;
const LOOPBACK = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
const MAX_BODY = 64 * 1024;
const WRITE_DEADLINE_MS = 1_500;

/** ops-svc가 읽는 차단 목록 둘의 이름과 ID(PEAKET_WAF_IPSET_V4·V6) */
export const LOCAL_WAF_IP_SETS = Object.freeze({ IPV4: 'local-blocked-v4', IPV6: 'local-blocked-v6' });

/** WAF의 IP 집합 대역. 바꿀 때마다 잠금 토큰이 바뀌고, 낡은 토큰으로는 바꾸지 못한다 */
function memoryIpSets() {
  const sets = new Map(Object.entries(LOCAL_WAF_IP_SETS).map(([version, id]) => [id, { version, addresses: [], lockToken: randomUUID() }]));
  const fail = (type) => ({ status: 400, body: { __type: type, message: type } });
  return {
    GetIPSet({ Id }) {
      const set = sets.get(Id);
      if (!set) return fail('WAFNonexistentItemException');
      return { status: 200, body: { LockToken: set.lockToken, IPSet: { Name: Id, Id, ARN: `arn:aws:wafv2:local:000000000000:regional/ipset/${Id}/${Id}`, IPAddressVersion: set.version, Addresses: set.addresses } } };
    },
    UpdateIPSet({ Id, Addresses, LockToken }) {
      const set = sets.get(Id);
      if (!set) return fail('WAFNonexistentItemException');
      if (LockToken !== set.lockToken) return fail('WAFOptimisticLockException');
      sets.set(Id, { ...set, addresses: Addresses, lockToken: randomUUID() });
      return { status: 200, body: { NextLockToken: sets.get(Id).lockToken } };
    },
  };
}

const writerModule = (path) => import(pathToFileURL(join(WRITER_DIST, path)).href);

/** 메모리 엣지 저장소. 쓰기 함수의 EdgeStore 포트와 엣지 함수의 kvs.get이 같은 값을 본다 */
async function memoryStore(initial) {
  const { StoreConflict } = await writerModule('domain/ports.js');
  const values = new Map(Object.entries(initial));
  let revision = 1;
  const change = (expected, apply) => {
    if (expected !== String(revision)) throw new StoreConflict();
    apply();
    revision++;
  };
  return {
    revision: async () => String(revision),
    read: async (key) => values.get(key) ?? null,
    put: async (key, value, expected) => change(expected, () => values.set(key, value)),
    delete: async (key, expected) => change(expected, () => values.delete(key)),
    async get(key, options) {
      const value = values.get(key);
      if (value === undefined) throw new Error('KeyNotFound');
      return options?.format === 'json' ? JSON.parse(value) : value;
    },
  };
}

/** CloudFront Functions 원문을 읽어 handler를 얻는다. 가져오기 두 줄은 넣어 준 값으로 바꾼다 */
function loadEdgeFunction(store, webOrigin) {
  const source = readFileSync(EDGE_FUNCTION, 'utf8')
    .replace(/^import .*;\r?$/gm, '')
    .replace(/^var WEB_ORIGIN = .*$/m, `var WEB_ORIGIN = ${JSON.stringify(webOrigin)};`);
  const sandbox = { cf: { kvs: () => store }, crypto, Buffer };
  vm.runInNewContext(`${source}\n;this.handler = handler;`, sandbox, { filename: EDGE_FUNCTION });
  return sandbox.handler;
}

const wrapValues = (object) => Object.fromEntries(Object.entries(object ?? {}).map(([name, value]) => [name, { value }]));

/** 엣지 함수가 돌려준 것(요청이면 넘기기, statusCode가 있으면 바로 답하기)을 게이트웨이 대역이 읽을 꼴로 옮긴다 */
function viewerAnswer(result) {
  if (result.statusCode === undefined) return { forward: true, unsigned: result.headers['x-peaket-arrival']?.value === 'unsigned' };
  return {
    forward: false,
    status: result.statusCode,
    headers: Object.fromEntries(Object.entries(result.headers).map(([name, { value }]) => [name, value])),
    setCookies: Object.entries(result.cookies ?? {}).map(([name, { value, attributes }]) => `${name}=${value}; ${attributes}`),
    body: result.body.data,
  };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('본문이 너무 크다');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * @param {{ port?: number, arrivalKey: string, webOrigin: string, env?: Record<string, string | undefined> }} o arrivalKey는 queue-svc의 PEAKET_ARRIVAL_COOKIE_KEY와 같은 값
 */
export async function startLocalEdge(o) {
  if (!['local', 'ci'].includes(o.env?.PEAKET_ENV ?? '')) throw new Error('엣지 대역은 PEAKET_ENV가 local·ci일 때만 돈다');
  const at = o.arrivalKey.indexOf(':');
  if (at < 1) throw new Error('PEAKET_ARRIVAL_COOKIE_KEY는 <kid>:<키> 꼴이어야 한다');
  const kid = o.arrivalKey.slice(0, at);
  const store = await memoryStore({ 'arr:cur': kid, [`arr:key:${kid}`]: o.arrivalKey.slice(at + 1) });
  const { checkRequest } = await writerModule('domain/rules.js');
  const { writeEdgeFlag } = await writerModule('application/write-edge-flag.js');
  const edgeFunction = loadEdgeFunction(store, new URL(o.webOrigin).origin);

  async function writeMode(event) {
    const now = Date.now();
    const checked = checkRequest('mode', event, now);
    if (!checked.ok) return { schema: 1, result: 'REJECTED', reason: checked.reason };
    const { response } = await writeEdgeFlag(store, { scope: 'mode', key: checked.key, entry: checked.entry }, { now, deadlineMs: WRITE_DEADLINE_MS, random: Math.random });
    return response;
  }

  async function viewerRequest(q) {
    const headers = typeof q.authorization === 'string' ? wrapValues({ authorization: q.authorization }) : {};
    const request = { method: q.method, uri: q.uri, querystring: {}, headers, cookies: wrapValues(q.cookies) };
    return viewerAnswer(await edgeFunction({ version: '1.0', context: { requestId: randomUUID(), eventType: 'viewer-request' }, request }));
  }

  const ipSets = memoryIpSets();
  /** 본문을 받아 {status, body}를 주는 함수 */
  const routeOf = (req) => {
    if (req.method !== 'POST' || !LOOPBACK.test(req.headers.host ?? '')) return undefined;
    const ok = (run) => async (q) => ({ status: 200, body: await run(q) });
    if (req.url === '/viewer-request') return ok(viewerRequest);
    if (INVOKE.test(req.url ?? '')) return ok(writeMode);
    const action = /^AWSWAF_\d+\.(\w+)$/.exec(req.headers['x-amz-target'] ?? '')?.[1];
    return action && Object.hasOwn(ipSets, action) ? ipSets[action] : undefined;
  };
  const server = createServer(async (req, res) => {
    const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.method === 'GET' && req.url === '/healthz') return send(200, { ok: true });
    const route = routeOf(req);
    if (!route) return send(404, { message: 'Not Found' });
    try {
      const { status, body } = await route(await readJson(req));
      send(status, body);
    } catch (error) {
      console.error(`[local-edge] ${req.url}: ${error instanceof Error ? error.message : String(error)}`);
      send(500, { message: 'Internal Error' });
    }
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? 0, '127.0.0.1', done);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
      }),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PEAKET_ARRIVAL_COOKIE_KEY: arrivalKey, PEAKET_WEB_ORIGIN: webOrigin } = process.env;
  if (!arrivalKey || !webOrigin) throw new Error('PEAKET_ARRIVAL_COOKIE_KEY와 PEAKET_WEB_ORIGIN이 있어야 한다');
  const edge = await startLocalEdge({ port: Number(process.argv[2] ?? 0), arrivalKey, webOrigin, env: process.env });
  console.log(`엣지 대역: ${edge.url}`);
}
