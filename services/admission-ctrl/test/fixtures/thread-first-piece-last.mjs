// 시험용 작업 스레드: 첫 조각의 답만 쥐고 있다가 신호를 받고서 보낸다. 다른 조각의 답이 먼저 온다. test/root-calculator.test.ts가 쓴다
import { BroadcastChannel, parentPort } from 'node:worker_threads';

/** 정렬한 sha256('member-{i}') 40,000개의 첫 16,384개의 루트(reference/shuffle.py의 mth()) */
const FIRST_PIECE = '25c45a1d22ee2ec6dc1df0ad03794718d8e0764a07c4bf87dee9a1f44862691e';
const port = parentPort;
if (!port) throw new Error('작업 스레드 안에서만 쓴다');

/** @param {unknown} v @returns {boolean} */
const holdsFirst = (v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') === FIRST_PIECE : v !== null && typeof v === 'object' && Object.values(v).some(holdsFirst));
const send = port.postMessage.bind(port);
/** @type {unknown[]} */
const held = [];
const signal = new BroadcastChannel('peaket-root-first-piece');
signal.onmessage = (event) => {
  if (/** @type {{ data: unknown }} */ (event).data !== 'release') return;
  for (const m of held.splice(0)) send(m);
};
port.postMessage = (message) => {
  if (!holdsFirst(message)) return send(message);
  held.push(message);
  // 쥐었다고 알린다. 시험은 쥔 뒤에만 놓으라고 하므로 어느 쪽이 먼저 와도 멈추지 않는다
  signal.postMessage('holding');
};
await import(new URL('../../src/modules/batch/adapters/root-thread.ts', import.meta.url).href);
