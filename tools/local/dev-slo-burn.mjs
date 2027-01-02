#!/usr/bin/env node
// 로컬 개발 서버에서 허용 실패가 빨리 줄어 소진 경보가 울리게 한다(SCR-030, POL-021 C-2, ADR-0062 결정 43). 로컬 전용이다.
// 운영에서는 좌석 잡기가 실제로 실패해야 울린다. 로컬에서는 좌석 잡기 실패 지표만 이 파일이 1분 동안 늘려 낸다.
// 그 뒤는 모두 진짜다: 운영의 기록 규칙이 10배 소진을 판단하고, 입장 제어가 그 신호를 읽어 동시 예매 인원을 줄이고, 관제가 그 사실을 읽는다.
// 로컬은 자동 입장 조절을 꺼 두므로 서버를 `node tools/local/dev-stack.mjs up --auto-admission`으로 켰을 때만 인원이 줄어든다.
// 쓰는 법(로컬 서버 폴더에서):
//   node tools/local/dev-slo-burn.mjs on    경보를 울린다. 1분 뒤 저절로 멈춘다
//   node tools/local/dev-slo-burn.mjs off   곧바로 멈춘다
//   node tools/local/dev-slo-burn.mjs       지금 상태를 보인다
// 운영처럼 경보는 회차를 가리지 않는다. 지금 판매 중인 모든 회차의 인원이 함께 줄고, 관제의 남은 허용 실패는 70분 동안 낮게 보인다.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStage } from './flows/lib/stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = '쓰는 법: node tools/local/dev-slo-burn.mjs [on|off]';
/** 실패를 늘리는 시간. 규칙이 보는 20초와 2분 창에 모두 잡히고도 남는다 */
export const BURN_SECONDS = 60;
/** 규칙(slo-onsale.yaml)이 읽는 좌석 잡기 실패 수. 이름표는 purchase-svc가 내는 것과 같다 */
const HOLD_FAILURES = 'http_server_request_duration_seconds_count{service="purchase-svc",route="/v1/events/{eventId}/holds",method="POST",status_class="5xx"}';

export const burnFileOf = (serverRoot) => join(serverRoot, '.cache', 'peaket-dev', 'slo-burn.json');

/** 울리기 시작한 시각(밀리초). 켠 적이 없으면 undefined */
export const readBurn = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).startedAtMs : undefined);

/** @param {'on' | 'off'} choice */
export function setBurn(file, choice, nowMs = Date.now()) {
  if (choice !== 'on' && choice !== 'off') throw new Error(USAGE);
  if (choice === 'off') return rmSync(file, { force: true });
  mkdirSync(dirname(file), { recursive: true });
  return writeFileSync(file, JSON.stringify({ startedAtMs: nowMs }));
}

const secondsSince = (startedAtMs, nowMs) => Math.floor((nowMs - startedAtMs) / 1_000);
export const isBurning = (startedAtMs, nowMs) => startedAtMs !== undefined && secondsSince(startedAtMs, nowMs) < BURN_SECONDS;

/** 늘 0부터 낸다. 처음 나타난 지표는 늘어난 것으로 세지 않아, 켤 때 비로소 내면 경보가 늦는다 */
export function burnMetrics(startedAtMs, nowMs) {
  const failures = startedAtMs === undefined ? 0 : Math.min(BURN_SECONDS, Math.max(0, secondsSince(startedAtMs, nowMs)));
  return `${HOLD_FAILURES} ${failures}\n`;
}

/** 지표를 낸다. 파일을 읽을 때마다 다시 봐서 켜고 끄는 것이 바로 나타난다 */
export function startBurnExporter({ port, file, now = Date.now }) {
  const server = createServer((req, res) => {
    const isMetrics = req.url === '/metrics';
    res.writeHead(isMetrics ? 200 : 404, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(isMetrics ? burnMetrics(readBurn(file), now()) : '');
  });
  server.listen(port, '127.0.0.1');
  return server;
}

function main() {
  const [choice] = process.argv.slice(2);
  const file = burnFileOf(REPO);
  // 로컬 서버가 아니면 여기서 멈춘다
  const isAutomatic = openStage(REPO).env('admission').PEAKET_PROMETHEUS_URL !== undefined;
  if (choice === 'on' && !isAutomatic) throw new Error('이 서버는 자동 입장 조절을 끄고 켜져 있어 경보가 울려도 인원이 줄지 않습니다. `node tools/local/dev-stack.mjs up --auto-admission`으로 다시 켜 주세요');
  if (choice !== undefined) setBurn(file, choice);
  console.log(isBurning(readBurn(file), Date.now()) ? '좌석 잡기 실패를 늘리고 있습니다. 20초쯤 뒤 관제의 동시 예매 인원이 줄어듭니다.' : '좌석 잡기 실패를 늘리지 않습니다.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
