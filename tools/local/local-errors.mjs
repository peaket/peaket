#!/usr/bin/env node
// 로컬 서버의 오류 모음(Sentry) 대역. 관제 대시보드의 '새로 생긴 오류'가 읽는 목록 하나만 답한다. 로컬 전용이고 루프백에만 뜬다.
// - 지어낸 값이 아니다. 서비스 로그(.cache/peaket-dev/logs)의 오류 줄을 실제로 세어, 같은 서비스의 같은 오류끼리 묶는다.
// - 로컬의 '배포'는 서버를 켜는 일이다. 지난번까지 본 적 없는 오류가 '새로 생긴 오류'다. 본 오류는 파일에 적어 둔다.
// 실행: PEAKET_ENV=local node tools/local/local-errors.mjs <포트> <로그 폴더> <본 오류 파일>
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ISSUES = /^\/api\/0\/organizations\/[^/]+\/issues\/$/;
const DAY_MS = 24 * 60 * 60_000;
const READ_STEP = 4 * 1024 * 1024;

/** 로그 한 줄이 오류면 어느 묶음인지 */
export function errorOf(line) {
  if (!line.includes('"level":"error"')) return undefined;
  try {
    const { service, msg, ts, err } = JSON.parse(line);
    const title = `${service}: ${[err?.type, msg].filter(Boolean).join(' — ')}`;
    return { shortId: `LOCAL-${createHash('sha256').update(title).digest('hex').slice(0, 6).toUpperCase()}`, title, at: Date.parse(ts) };
  } catch {
    return undefined;
  }
}

/** 로그 폴더를 이어 읽으며 묶음마다 센다. 읽은 자리를 기억해 같은 줄을 두 번 세지 않는다 */
export function errorLog(dir) {
  const offsets = new Map();
  const groups = new Map();
  const add = ({ shortId, title, at }) => {
    const group = groups.get(shortId) ?? { shortId, title, times: [] };
    group.times.push(at);
    groups.set(shortId, group);
  };
  const readNew = (name) => {
    const path = join(dir, name);
    const size = statSync(path).size;
    // 서버를 다시 켜면 로그가 처음부터 다시 쌓인다
    let at = size < (offsets.get(name) ?? 0) ? 0 : (offsets.get(name) ?? 0);
    const fd = openSync(path, 'r');
    try {
      while (at < size) {
        const buffer = Buffer.alloc(Math.min(READ_STEP, size - at));
        readSync(fd, buffer, 0, buffer.length, at);
        const end = buffer.lastIndexOf(10);
        // 줄이 아직 다 쓰이지 않았으면 다음에 읽는다
        if (end < 0) break;
        for (const line of buffer.subarray(0, end).toString('utf8').split('\n')) {
          const found = errorOf(line);
          if (found) add(found);
        }
        at += end + 1;
      }
    } finally {
      closeSync(fd);
    }
    offsets.set(name, at);
  };
  return {
    /** 최근 하루에 난 오류 묶음. 많이 난 차례 */
    recent(nowMs) {
      for (const name of readdirSync(dir).filter((n) => n.endsWith('.log'))) readNew(name);
      for (const group of groups.values()) group.times = group.times.filter((t) => t > nowMs - DAY_MS);
      return [...groups.values()].filter((g) => g.times.length > 0).map(({ shortId, title, times }) => ({ shortId, title, count: String(times.length) })).sort((a, b) => Number(b.count) - Number(a.count));
    },
  };
}

/** @param {{ port?: number, logs: string, seenFile: string, env: Record<string, string | undefined>, now?: () => number }} o */
export async function startLocalErrors({ port = 0, logs, seenFile, env, now = Date.now }) {
  if (env.PEAKET_ENV !== 'local') throw new Error('오류 모음 대역은 PEAKET_ENV가 local일 때만 뜬다');
  const before = new Set(existsSync(seenFile) ? JSON.parse(readFileSync(seenFile, 'utf8')) : []);
  const log = errorLog(logs);
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://local-errors');
    if (req.method !== 'GET' || !ISSUES.test(url.pathname)) return res.writeHead(404).end();
    const all = log.recent(now());
    writeFileSync(seenFile, JSON.stringify([...new Set([...before, ...all.map((g) => g.shortId)])]));
    const onlyNew = (url.searchParams.get('query') ?? '').includes('first-release:latest');
    const limit = Number(url.searchParams.get('limit') ?? 100);
    const issues = all.filter((g) => !onlyNew || !before.has(g.shortId)).slice(0, limit);
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(issues));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [port, logs, seenFile] = process.argv.slice(2);
  if (!seenFile) throw new Error('쓰는 법: PEAKET_ENV=local node tools/local/local-errors.mjs <포트> <로그 폴더> <본 오류 파일>');
  const { url } = await startLocalErrors({ port: Number(port), logs, seenFile, env: process.env });
  console.log(`오류 모음 대역: ${url}`);
}
