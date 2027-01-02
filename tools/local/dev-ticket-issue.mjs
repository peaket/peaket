#!/usr/bin/env node
// 로컬 개발 서버에서 회차 하나의 발권만 거절되게 해, 돈은 냈는데 표가 나오지 않은 주문을 만든다(SCR-045, F-06-3). 로컬 전용이다.
// 구매 서버와 티켓 서버 사이의 중계가 그 회차의 발권 요청에만 거절을 답한다. 결제, 미발권 판단, CS 처리함에 건을 여는 일, 다시 발권은 모두 진짜다.
// 결제사 흉내의 장애로는 이 건이 생기지 않는다: 결제가 늦으면 '결제 확인 중'이 됐다가 확정되고, 실패하면 표를 낼 까닭이 없다.
// 쓰는 법(로컬 서버 폴더에서):
//   node tools/local/dev-ticket-issue.mjs <회차 ID> refuse   그 회차의 발권을 거절한다. 이때부터 산 표는 나오지 않는다
//   node tools/local/dev-ticket-issue.mjs <회차 ID> normal   되돌린다. 이미 생긴 건은 처리함의 [다시 발권]으로 표가 나온다
//   node tools/local/dev-ticket-issue.mjs                    지금 거절하는 회차를 보인다
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:http2';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lit, openStage } from './flows/lib/stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = '쓰는 법: node tools/local/dev-ticket-issue.mjs [<회차 ID> <refuse|normal>]';
const ISSUE_PATH = '/peaket.ticket.v1.TicketService/IssueTickets';
/** 티켓 서버가 발권을 받지 않을 때 내는 답(ticket.grpc.ts). 구매 서버는 이 답이면 다시 보내지 않고 사람에게 넘긴다 */
const FAILED_PRECONDITION = 9;
const UNAVAILABLE = 14;

export const refusedEventsFileOf = (serverRoot) => join(serverRoot, '.cache', 'peaket-dev', 'ticket-issue-refused.json');
export const readRefusedEvents = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);

/** 회차 하나의 발권을 정하고 거절하는 회차 목록을 돌려준다 @param {'refuse' | 'normal'} choice */
export function setRefused(file, eventId, choice) {
  const others = readRefusedEvents(file).filter((id) => id !== eventId);
  const next = choice === 'refuse' ? [...others, eventId] : others;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(next));
  return next;
}

const answerStatus = (stream, code, message) => {
  if (!stream.destroyed && !stream.headersSent) stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': String(code), 'grpc-message': encodeURIComponent(message) }, { endStream: true });
};

/** 요청을 그대로 넘기고 답의 본문과 끝머리(gRPC 상태)를 그대로 돌려준다 */
function forward(stream, headers, body, session) {
  const upstream = session.request(headers);
  let trailers = {};
  upstream.on('response', (answer, flags) => {
    if (stream.destroyed) return;
    // 오류 답은 본문 없이 머리만 온다
    const isHeadersOnly = (flags & 1) === 1;
    stream.respond(answer, isHeadersOnly ? { endStream: true } : { waitForTrailers: true });
  });
  upstream.on('trailers', (t) => (trailers = t));
  upstream.on('data', (chunk) => !stream.destroyed && stream.write(chunk));
  upstream.on('end', () => !stream.destroyed && !stream.writableEnded && stream.end());
  upstream.on('error', () => answerStatus(stream, UNAVAILABLE, 'ticket-svc에 닿지 못했다'));
  stream.on('wantTrailers', () => stream.sendTrailers(trailers));
  stream.on('close', () => upstream.close());
  upstream.end(body);
}

/** 구매 서버 → 티켓 서버 사이의 중계. refused()에 든 회차의 발권만 거절하고 나머지는 그대로 넘긴다 */
export function startTicketRelay({ port, upstream, refused }) {
  let session;
  const upstreamSession = () => {
    if (session && !session.closed && !session.destroyed) return session;
    session = connect(upstream);
    // 티켓 서버가 다시 뜨는 동안의 오류는 요청마다 '닿지 못했다'로 답한다
    session.on('error', () => {});
    return session;
  };
  const server = createServer();
  server.on('stream', async (stream, headers) => {
    stream.on('error', () => {});
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    // 회차 ID는 protobuf 본문에 글자 그대로 들어 있다
    if (headers[':path'] === ISSUE_PATH && refused().some((eventId) => body.includes(eventId))) return answerStatus(stream, FAILED_PRECONDITION, '로컬 상황 도구가 이 회차의 발권을 거절한다');
    return forward(stream, headers, body, upstreamSession());
  });
  server.on('close', () => session?.destroy());
  server.listen(port, '127.0.0.1');
  return server;
}

function main() {
  const [eventId, choice] = process.argv.slice(2);
  const file = refusedEventsFileOf(REPO);
  // 로컬 서버가 아니면 여기서 멈춘다
  const stage = openStage(REPO);
  const show = (ids) => console.log(ids.length === 0 ? '모든 회차의 표가 보통처럼 나옵니다.' : `발권을 거절하는 회차: ${ids.join(', ')}`);
  if (eventId === undefined) return show(readRefusedEvents(file));
  if (choice !== 'refuse' && choice !== 'normal') throw new Error(USAGE);
  if (stage.rows('core', `select id from event where id::text = ${lit(eventId)}`).length !== 1) throw new Error(`회차를 찾지 못했습니다: ${eventId}`);
  return show(setRefused(file, eventId, choice));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
