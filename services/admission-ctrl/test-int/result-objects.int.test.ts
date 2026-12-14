// 셔플 결과 파일 4,096개를 실제 S3 REST(moto)에 올린다(docs/features/queue-admission.md Q-T72 ①④, §2 '결과 파일', ADR-0232 결정 1, ADR-0456 결정 9).
// 하나가 끝내 실패하면 던지고, 같은 입력으로 다시 쓰면 모두 있고 바이트가 같다. 실패는 이 시험의 앞단 서버가 그 키의 PUT만 503으로 막아 만든다.
import { execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import * as batch from '../src/modules/batch/index.js';
import { ObjectStoreResultFiles } from '../src/modules/batch/index.js';

const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const BUCKET = 'peaket-it-results';
const AUTH = 'AWS4-HMAC-SHA256 Credential=test/20260101/ap-northeast-2/s3/aws4_request, SignedHeaders=host, Signature=abc';
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

let container = '';
let moto = '';
/** 앞단: 막을 키의 PUT만 503으로 답하고 나머지는 moto로 넘긴다 */
let blocked = '';
let blockedHits = 0;
let front = '';
const proxy = createServer((req, res) => {
  if (blocked && req.method === 'PUT' && (req.url ?? '').split('?')[0]!.endsWith(blocked)) {
    blockedHits++;
    req.resume();
    res.writeHead(503, { 'content-type': 'application/xml' });
    res.end('<Error><Code>SlowDown</Code><Message>x</Message></Error>');
    return;
  }
  const to = new URL(moto);
  const up = request({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => res.destroy());
  req.pipe(up);
});

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  container = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', container, '5000/tcp']).split('\n')[0]!.trim();
  moto = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  for (const end = Date.now() + 60_000; ; ) {
    const up = await fetch(moto).then((r) => r.status < 500, () => false);
    if (up) break;
    if (Date.now() > end) throw new Error('moto가 뜨지 않았다');
    await new Promise((r) => setTimeout(r, 100));
  }
  expect((await fetch(`${moto}/${BUCKET}`, { method: 'PUT' })).status).toBe(200);
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  front = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
}, 180_000);
afterAll(async () => {
  proxy.closeAllConnections();
  await new Promise<void>((r) => proxy.close(() => r()));
  if (container) docker(['rm', '-f', '-v', container]);
  vi.unstubAllEnvs();
});

/** 접두사 아래 객체 키를 모두 센다(목록은 1,000개씩 온다) */
async function list(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token = '';
  do {
    const q = new URLSearchParams({ 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) });
    const xml = await (await fetch(`${moto}/${BUCKET}?${q}`, { headers: { authorization: AUTH } })).text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1]!);
    token = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? '';
  } while (token);
  return keys;
}
const three = (i: number) => i.toString(16).padStart(3, '0');
const FILES = new Map(Array.from({ length: 4_096 }, (_, i) => [three(i), i % 2 === 0 ? { [`${three(i)}${'a'.repeat(61)}`]: i + 1 } : {}] as [string, Record<string, number>]));

test('[ASVS v5.0.0-16.5.2] Q-T72 ①④ 결과 파일 4,096개를 쓰다 하나가 끝내 실패하면 던지고, 같은 입력으로 다시 쓰면 모두 있고 바이트가 같다', async () => {
  const make = (batch as unknown as { resultFilesFromEnv?: (env: Record<string, string | undefined>, warn: (message: string) => void) => ObjectStoreResultFiles }).resultFilesFromEnv;
  if (!make) throw new Error('구현 없음: src/modules/batch/index.ts가 resultFilesFromEnv를 내놓지 않는다');
  const files = make({ PEAKET_ENV: 'ci', PEAKET_QUEUE_FILES_BUCKET: BUCKET, PEAKET_QUEUE_FILES_S3_ENDPOINT: front }, () => undefined);
  expect(files).toBeInstanceOf(ObjectStoreResultFiles);
  const prefix = 'queue/fallback/v1/queues/evt-int-1/shuffle-results/';
  blocked = `${prefix}7ff.json`;
  await expect(files.write('evt-int-1', 'lobby', FILES)).rejects.toThrow();
  // 결과 파일은 3번 [가정]까지 시도한다
  expect(blockedHits).toBe(3);
  expect(await list(prefix)).not.toContain(`${prefix}7ff.json`);
  blocked = '';
  await files.write('evt-int-1', 'lobby', FILES);
  const keys = await list(prefix);
  expect(keys).toHaveLength(4_096);
  expect(new Set(keys)).toEqual(new Set([...FILES.keys()].map((p) => `${prefix}${p}.json`)));
  for (const p of ['000', '001', '7ff', '800', 'fff']) {
    const r = await fetch(`${moto}/${BUCKET}/${prefix}${p}.json`, { headers: { authorization: AUTH } });
    expect(r.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(r.headers.get('cache-control')).toBe('public, max-age=60');
    expect(r.headers.get('expires')).toBeNull();
    expect(await r.text()).toBe(JSON.stringify(FILES.get(p)));
  }
}, 300_000);
