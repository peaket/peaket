#!/usr/bin/env node
// 로컬 개발 서버(dev-stack)의 흉내 카드 단말기에 카드를 댄다(ADR-0648). 로컬 전용이다.
// 매표소 화면에서 [단말기로 결제]를 누르면 흉내 결제사에 '카드를 기다리는 결제'가 생긴다. 실제 단말기가 없으므로 이 명령이 카드를 대신 댄다.
// 쓰는 법(로컬 서버 폴더에서): node tools/local/dev-terminal.mjs [approve|decline]   적지 않으면 승인한다
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareDemoSecrets } from './demo-auth.mjs';

const SIMULATOR = 'http://127.0.0.1:28085';
const RESULTS = { approve: 'APPROVE', decline: 'DECLINE' };

/** 카드를 기다리는 결제 모두에 카드를 댄다. 댄 결제의 주문 이름과 금액을 준다 */
export async function tapWaitingPayments(result, { origin = SIMULATOR, secretKey, fetch: send = fetch }) {
  const headers = { authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`, 'content-type': 'application/json' };
  const call = async (path, init) => {
    const res = await send(`${origin}${path}`, { headers, ...init });
    if (!res.ok) throw new Error(`흉내 결제사가 ${res.status}로 답했습니다: ${await res.text()}`);
    return res.json();
  };
  const { items } = await call('/sim/onsite/payments');
  for (const { paymentKey } of items) await call(`/sim/onsite/payments/${encodeURIComponent(paymentKey)}/tap`, { method: 'POST', body: JSON.stringify({ result }) });
  return items.map(({ orderName, amount }) => ({ orderName, amount }));
}

async function main() {
  const result = RESULTS[process.argv[2] ?? 'approve'];
  if (!result) throw new Error('쓰는 법: node tools/local/dev-terminal.mjs [approve|decline]');
  const { secrets } = prepareDemoSecrets();
  const tapped = await tapWaitingPayments(result, { secretKey: secrets.pgSim.secretKey });
  if (tapped.length === 0) console.log('카드를 기다리는 결제가 없습니다. 매표소 화면에서 먼저 결제를 시작해 주세요.');
  for (const { orderName, amount } of tapped) console.log(`${result === 'APPROVE' ? '승인' : '거절'}: ${orderName} ${amount.toLocaleString('ko-KR')}원`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
