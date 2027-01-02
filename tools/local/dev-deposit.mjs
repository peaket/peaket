#!/usr/bin/env node
// 로컬 개발 서버의 흉내 결제사에서 받은 가상계좌에 입금한다(SCR-011, P-T36). 로컬 전용이다.
// 결제 화면에서 가상계좌를 고르면 계좌번호가 나오고 '입금 대기'가 된다. 이 명령이 구매자를 대신해 돈을 넣고, 결제사처럼 결제 서버에 입금을 알린다.
// 쓰는 법(로컬 서버 폴더에서):
//   node tools/local/dev-deposit.mjs            입금을 기다리는 계좌 모두에 입금한다
//   node tools/local/dev-deposit.mjs <주문 ID>  그 주문만. 주문 ID는 화면 주소에 있다
//   node tools/local/dev-deposit.mjs --list     기다리는 계좌만 보인다
// 흉내 결제사는 메모리에만 담아 두므로 서버를 다시 켜기 전에 입금해야 한다.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareDemoSecrets } from './demo-auth.mjs';

const SIMULATOR = 'http://127.0.0.1:28085';
const PAYMENT = 'http://127.0.0.1:28084';

/**
 * 기다리는 계좌에 입금하고 입금 통보를 결제 서버로 보낸다. 넣은 결제의 이름과 금액을 준다
 * @param {{ orderId?: string, secretKey: string, simulator?: string, payment?: string, fetch?: typeof fetch }} o
 */
export async function depositWaiting({ orderId, secretKey, simulator = SIMULATOR, payment = PAYMENT, fetch: send = fetch }) {
  const call = simulatorCall({ secretKey, simulator, send });
  const { items } = await call('/sim/deposits');
  const chosen = items.filter((p) => orderId === undefined || p.orderId === orderId);
  for (const { paymentKey, orderId: id } of chosen) {
    await call(`/sim/deposits/${encodeURIComponent(paymentKey)}`, { method: 'POST' });
    const callbacks = await call(`/sim/deposit-callbacks?orderId=${encodeURIComponent(id)}`);
    const res = await send(`${payment}/v1/webhooks/toss`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(callbacks.at(-1)) });
    if (!res.ok) throw new Error(`결제 서버가 입금 통보를 ${res.status}로 받았습니다`);
  }
  return chosen;
}

const simulatorCall = ({ secretKey, simulator = SIMULATOR, send = fetch }) => async (path, init) => {
  const res = await send(`${simulator}${path}`, { headers: { authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}` }, ...init });
  if (!res.ok) throw new Error(`흉내 결제사가 ${res.status}로 답했습니다: ${await res.text()}`);
  return res.json();
};

const lineOf = (p) => `${p.orderName} ${p.amount.toLocaleString('ko-KR')}원 · 계좌 ${p.accountNumber} · 주문 ${p.orderId}`;

async function main() {
  const [arg] = process.argv.slice(2);
  const { secretKey } = prepareDemoSecrets().secrets.pgSim;
  if (arg === '--list') {
    const { items } = await simulatorCall({ secretKey })('/sim/deposits');
    return console.log(items.length === 0 ? '입금을 기다리는 계좌가 없습니다.' : items.map(lineOf).join('\n'));
  }
  const done = await depositWaiting({ secretKey, ...(arg ? { orderId: arg } : {}) });
  return console.log(done.length === 0 ? '입금을 기다리는 계좌가 없습니다. 결제 화면에서 가상계좌로 먼저 결제해 주세요.' : done.map((p) => `입금: ${lineOf(p)}`).join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
