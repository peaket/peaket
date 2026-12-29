#!/usr/bin/env node
// 로컬 개발 서버(dev-stack)에 예매하러 온 사람을 흉내 내 보낸다. 관제 대시보드의 그래프가 움직이는 것을 볼 때 쓴다. 로컬 전용이다.
// - 한 사람은 사전 검증 → 대기열 진입 → 입장 → 좌석 화면 → 좌석 홀드 → 홀드 놓기 → 나가기를 한다. 결제는 하지 않아 판매·정산 기록이 남지 않는다.
// - 게이트웨이를 거치지 않고 서비스로 바로 보내며, 게이트웨이가 넣는 신원 머리를 이 도구가 넣는다(부하 시험과 같은 방식, loadtest/lib/v1.mjs).
// - 부하 시험이 아니다. 한도(1초 20명) 안에서만 보내고 결과를 성능 근거로 쓰지 않는다. 부하 시험은 loadtest/README.md다.
// 쓰는 법: node tools/local/dev-traffic.mjs [--event <회차 ID>] [--rate <1초 평균 인원>] [--minutes <분>]
import { createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { PurchaseSigner } from '../../loadtest/lib/purchase-auth.mjs';
import { v1Headers } from '../../loadtest/lib/v1.mjs';

const QUEUE = 'http://127.0.0.1:28082';
const PURCHASE = 'http://127.0.0.1:28083';
const CORE = 'http://127.0.0.1:28081';
/** 시드 공연 'BAM POP 단독 콘서트'의 회차 */
const DEFAULT_EVENT = 'e0000003-0000-4000-8000-000000000003';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_RATE = 20;
/** 차례를 이만큼 기다려도 오지 않으면 떠난다 */
const TURN_WAIT_MS = 60_000;
/** 사람 수가 평균의 0.4배에서 1.6배 사이를 이 주기로 오르내린다. 그래프가 납작하지 않게 하려는 것이다 */
const WAVE_SECONDS = 180;
const USAGE = '쓰는 법: node tools/local/dev-traffic.mjs [--event <회차 ID>] [--rate <1초 평균 인원>] [--minutes <분>]';

/** @returns {{ ok: true, eventId: string, rate: number, minutes: number } | { ok: false, message: string }} */
export function parseArgs(argv) {
  const out = { ok: true, eventId: DEFAULT_EVENT, rate: 3, minutes: 10 };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (value === undefined) return { ok: false, message: `${name} 값이 없습니다` };
    if (name === '--event') out.eventId = value.toLowerCase();
    else if (name === '--rate') out.rate = Number(value);
    else if (name === '--minutes') out.minutes = Number(value);
    else return { ok: false, message: `모르는 인자입니다: ${name}` };
  }
  if (!UUID.test(out.eventId)) return { ok: false, message: '--event는 회차 ID(UUID)입니다' };
  if (!(out.rate > 0 && out.rate <= MAX_RATE)) return { ok: false, message: `--rate는 0보다 크고 ${MAX_RATE} 이하입니다. 더 큰 부하는 loadtest를 씁니다` };
  if (!(out.minutes > 0 && out.minutes <= 120)) return { ok: false, message: '--minutes는 0보다 크고 120 이하입니다' };
  return out;
}

/** 시작한 지 seconds초인 때의 1초 인원 */
export const rateAt = (seconds, rate) => rate * (1 + 0.6 * Math.sin((2 * Math.PI * seconds) / WAVE_SECONDS));

/** 구역(좌석 ID 목록) 하나에서 번호가 이어진 좌석 하나나 둘을 고른다 */
export function pickSeats(sections, random = Math.random) {
  const seats = sections[Math.floor(random() * sections.length)];
  const count = random() < 0.5 ? 1 : 2;
  const start = Math.floor(random() * Math.max(1, seats.length - count + 1));
  return seats.slice(start, start + count);
}

const nodeCrypto = {
  hmacSha256: (key, data) => new Uint8Array(createHmac('sha256', key).update(data).digest()),
  sha256: (data) => new Uint8Array(createHash('sha256').update(data).digest()),
};

/** 답을 읽는다. 기대한 상태가 아니면 어느 단계에서 몇 번으로 끝났는지를 던진다 */
async function send(step, url, { expected = [200], ...init } = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  const bytes = await res.arrayBuffer();
  if (!expected.includes(res.status)) throw new Error(`${step} ${res.status}`);
  // 좌석 상태는 JSON이 아니라 바이트 묶음이고, 이 도구는 그 내용을 읽지 않는다
  const isJson = res.headers.get('content-type')?.includes('json') && bytes.byteLength > 0;
  return { status: res.status, body: isJson ? JSON.parse(Buffer.from(bytes).toString('utf8')) : null };
}

/** 구매 세션의 서명 요청. 서버는 요청마다 하나씩 커지는 번호와 본문의 서명을 본다 */
function purchaseClient(headers, admissionToken, serverKey) {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = pair.publicKey.export({ format: 'jwk' });
  const clientKey = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
  const { kty, crv, x: sx, y: sy } = serverKey;
  const secret = diffieHellman({ privateKey: pair.privateKey, publicKey: createPublicKey({ key: { kty, crv, x: sx, y: sy }, format: 'jwk' }) });
  const signer = new PurchaseSigner(nodeCrypto, new Uint8Array(secret), admissionToken);
  const base = { ...headers, 'x-admission-token': admissionToken };
  return {
    open: (eventId) => send('좌석 화면', `${PURCHASE}/v1/events/${eventId}/seatmap-snapshot`, { headers: { ...base, 'x-client-ephemeral-key': clientKey } }),
    call(step, method, path, expected, body) {
      const text = body === undefined ? '' : JSON.stringify(body);
      return send(step, `${PURCHASE}${path}`, {
        method,
        expected,
        headers: { ...base, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...signer.sign(method, path, text), 'idempotency-key': randomUUID() },
        ...(body === undefined ? {} : { body: text }),
      });
    },
  };
}

async function waitForTurn(eventId, { seq, segment }) {
  const until = Date.now() + TURN_WAIT_MS;
  while (Date.now() < until) {
    const { body } = await send('대기 상태', `${QUEUE}/v1/queues/${eventId}/segment-states/${segment ?? Math.floor((seq - 1) / 1000)}.json`);
    if (body.serving >= seq) return;
    await sleep(Math.min(Math.max(body.pollHintMs, 1_000), 5_000));
  }
  throw new Error('차례가 오지 않음');
}

async function admit(eventId, headers, queueTicket) {
  const until = Date.now() + TURN_WAIT_MS;
  while (Date.now() < until) {
    const { body } = await send('입장', `${QUEUE}/v1/queues/${eventId}/admission`, { method: 'POST', headers, body: JSON.stringify({ queueTicket }) });
    if (body.status === 'ADMITTED') return body;
    if (body.status === 'VERIFYING') throw new Error('추가 검증으로 보냄');
    await sleep(body.retryAfterMs ?? (body.retryAfterSeconds ?? 1) * 1_000);
  }
  throw new Error('입장 자리가 나지 않음');
}

/** 한 사람의 방문. 좌석을 잡았으면 'held', 남이 먼저 잡았으면 'taken' */
async function visit(eventId, sections, runTag, visitor) {
  const headers = v1Headers(runTag, visitor, { json: true });
  const queue = (step, path, body) => send(step, `${QUEUE}/v1/queues/${eventId}/${path}`, { method: 'POST', headers, expected: [201], body: JSON.stringify(body) });
  const { body: verified } = await queue('사전 검증', 'pre-verifications', {});
  const { body: entry } = await queue('진입', 'entries', { preverifyToken: verified.preverifyToken });
  await waitForTurn(eventId, entry);
  const { admissionToken, serverEcdhPublicKey } = await admit(eventId, headers, entry.queueTicket);

  const { 'content-type': _, ...identity } = headers;
  const purchase = purchaseClient(identity, admissionToken, serverEcdhPublicKey);
  try {
    await purchase.open(eventId);
    await sleep(1_000 + Math.random() * 4_000);
    const held = await purchase.call('홀드', 'POST', `/v1/events/${eventId}/holds`, [201, 409], { seatIds: pickSeats(sections) });
    if (held.status === 409) return 'taken';
    await sleep(3_000 + Math.random() * 12_000);
    await purchase.call('홀드 놓기', 'DELETE', `/v1/holds/${held.body.holdId}`, [204]);
    return 'held';
  } finally {
    // 자리를 돌려주지 않으면 최대 체류 시각까지 남의 입장을 막는다
    await purchase.call('나가기', 'DELETE', `/v1/events/${eventId}/purchase-session`, [200, 204]).catch(() => undefined);
  }
}

async function sectionsOf(eventId) {
  const state = await send('판매 상태', `${QUEUE}/v1/queues/${eventId}/segment-states/0.json`);
  if (state.body.saleStatus !== 'ON_SALE') throw new Error(`이 회차는 지금 판매 중이 아닙니다(${state.body.saleStatus})`);
  const { body } = await send('좌석맵', `${CORE}${state.body.seatmapLayoutPath}`);
  return body.sections.map((s) => s.seats.seatId).filter((seatIds) => seatIds.length > 0);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(`${args.message}\n${USAGE}`);
    process.exit(2);
  }
  const { eventId, rate, minutes } = args;
  const sections = await sectionsOf(eventId);
  const runTag = Date.now().toString(36);
  const results = new Map();
  const count = (name) => results.set(name, (results.get(name) ?? 0) + 1);
  const report = () => [...results].map(([name, n]) => `${name} ${n}`).join(' · ');
  const visits = new Set();
  const startedAt = Date.now();
  let isStopping = false;
  process.once('SIGINT', () => (isStopping = true));
  console.log(`회차 ${eventId}에 1초 평균 ${rate}명씩 ${minutes}분 동안 보냅니다. 멈추려면 Ctrl+C`);

  let due = 0;
  let visitor = 0;
  for (let second = 1; !isStopping && second <= minutes * 60; second += 1) {
    for (due += rateAt(second, rate); due >= 1; due -= 1) {
      const one = visit(eventId, sections, runTag, (visitor += 1))
        .then((r) => count(r === 'held' ? '홀드하고 놓음' : '이미 잡힌 좌석'), (e) => count(e.message))
        .finally(() => visits.delete(one));
      visits.add(one);
    }
    if (second % 30 === 0) console.log(`${second}초: 지금 ${visits.size}명 예매 중 · ${report()}`);
    await sleep(Math.max(0, startedAt + second * 1_000 - Date.now()));
  }
  console.log(`새로 보내기를 멈췄습니다. 남은 ${visits.size}명이 나가기를 기다립니다`);
  await Promise.all(visits);
  console.log(`끝: ${report()}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`로컬 서버에 보내지 못했습니다: ${e.message}. 서버가 켜져 있는지 봅니다(node tools/local/dev-stack.mjs status)`);
    process.exitCode = 1;
  });
}
