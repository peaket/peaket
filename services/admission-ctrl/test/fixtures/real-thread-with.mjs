// 시험용 작업 스레드의 공용 부품: 진짜 스레드 파일(root-thread.ts)을 싣되, 부모에게 보내는 32바이트 답을 바꿔치기한다.
// 메시지 모양을 이 파일이 정하지 않으므로(답 안의 32바이트 값만 찾는다) 계산기와 스레드 사이의 약속이 바뀌어도 시험은 그대로다.
import { parentPort } from 'node:worker_threads';

const DIGEST_BYTES = 32;
const THREAD = new URL('../../src/modules/batch/adapters/root-thread.ts', import.meta.url).href;

/** @param {(digest: Uint8Array, n: number) => unknown} replace 이 스레드가 낸 n번째(0부터) 32바이트 답을 무엇으로 바꿀지 */
export async function realThreadWith(replace) {
  const port = parentPort;
  if (!port) throw new Error('작업 스레드 안에서만 쓴다');
  let seen = 0;
  const send = port.postMessage.bind(port);
  /** @param {unknown} v @returns {unknown} */
  const swap = (v) => {
    if (v instanceof Uint8Array && v.byteLength === DIGEST_BYTES) return replace(v, seen++);
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]));
    return v;
  };
  // 옮기기 목록(transferList)은 쓰지 않는다: 바꾼 값의 버퍼는 목록에 없다
  port.postMessage = (message) => send(swap(message));
  await import(THREAD);
}
