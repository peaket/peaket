#!/usr/bin/env node
// 로컬 개발 서버에 지금 바로 볼 회차를 하나 만든다(LCH-150). 로컬 전용이다. 파트너 등록부터 관제 승인까지 진짜 길을 지난다.
// - lobby: 오픈 전 대기실(SCR-007)이 지금 열려 있고 몇 분 뒤 판매가 열리는 회차. 시드 공연은 오픈이 하루 넘게 남아 대기실을 볼 수 없다.
// - sale:  1분 반쯤 뒤 판매가 열리는 회차
// 쓰는 법(로컬 서버 폴더에서, 서버를 켠 채로):
//   node tools/local/dev-event.mjs lobby [--minutes 15] [--pay simulator]
//   node tools/local/dev-event.mjs sale [--pay simulator]
// --pay simulator를 주면 그 회차만 흉내 결제사로 결제한다. 결제창이 바로 지나가고 가상계좌도 고를 수 있다(입금은 dev-deposit.mjs).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginAdmin, signOutAdmin } from './flows/lib/admin.mjs';
import { createSellableEvent } from './flows/lib/event.mjs';
import { useSimulator } from './flows/lib/payment.mjs';
import { openStage, URLS } from './flows/lib/stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = '쓰는 법: node tools/local/dev-event.mjs <lobby|sale> [--minutes 5~30] [--pay simulator]';
const MINUTE = 60_000;
/** 등록하면서 이미지를 만드는 동안 대기실이 먼저 열려 있게 하는 여유 */
const LOBBY_LEAD_MINUTES = 5;

/** @returns {{ kind: 'lobby' | 'sale', minutes: number, isSimulated: boolean }} */
export function parseArgs([kind, ...rest]) {
  const out = { kind, minutes: 15, isSimulated: false };
  for (let i = 0; i < rest.length; i += 2) {
    const [name, value] = rest.slice(i, i + 2);
    if (name === '--minutes' && Number(value) >= 5 && Number(value) <= 30) out.minutes = Number(value);
    else if (name === '--pay' && value === 'simulator') out.isSimulated = true;
    else throw new Error(USAGE);
  }
  if (kind !== 'lobby' && kind !== 'sale') throw new Error(USAGE);
  return out;
}

/** 가상계좌는 입장 하루 전까지 입금받는다. 판매를 나흘 열어 두면 그 기한이 남는다 */
const LONG_SALE_MS = 4 * 24 * 60 * MINUTE;

/** createSellableEvent에 더할 값. 대기실은 등록이 끝나기 전부터 열려 있어야 바로 볼 수 있다 */
export function eventPlan({ kind, minutes, isSimulated }) {
  return {
    ...(kind === 'lobby' ? { openInMs: minutes * MINUTE, eventOptions: { lobbyMinutes: minutes + LOBBY_LEAD_MINUTES } } : {}),
    ...(isSimulated ? { schedule: { saleMs: LONG_SALE_MS } } : {}),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const stage = openStage(REPO);
  const partner = await loginAdmin(stage, 'stella-admin');
  const ops = await loginAdmin(stage, 'minho');
  const opensAt = (ms) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  try {
    const event = await createSellableEvent({ stage, partner, ops, title: options.kind === 'lobby' ? '오픈 전 대기실' : '바로 여는 회차', ...eventPlan(options) });
    if (options.isSimulated) useSimulator(stage, { adjusted: (note) => console.log(note) }, event.eventId);
    console.log(`만들었습니다: ${event.title}`);
    console.log(`  오픈    ${opensAt(event.openAtMs)}`);
    console.log(`  대기실  ${URLS.web}/queue/${event.eventId}`);
    console.log(`  공연    ${URLS.web}/events/${event.eventId}`);
  } finally {
    await signOutAdmin(partner);
    await signOutAdmin(ops);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
