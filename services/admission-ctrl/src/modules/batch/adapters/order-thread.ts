// 참가자 정렬이나 셔플 순번 하나를 하고 끝나는 워커 스레드(ADR-0624·0626). thread-order-maker.ts가 띄운다.
// 시험에서는 빌드하지 않은 원본(.ts)으로 실리므로 다른 원본 파일을 가져오지 않는다. @peaket/shuffle은 어디서나 빌드한 dist를 읽는다.
import { parentPort, workerData } from 'node:worker_threads';
import { shuffleOrder, sortPacked } from '@peaket/shuffle';

/** workerData가 이 값일 때만 일을 받는다 */
export const ORDER_THREAD = 'peaket-order';

export type OrderTask = { packed: Uint8Array } | { count: number; key: Uint8Array };

if (parentPort && workerData === ORDER_THREAD) {
  const port = parentPort;
  port.once('message', (task: OrderTask) => {
    // 정렬한 목록은 SharedArrayBuffer 위에 있어 복사 없이 함께 본다
    if ('packed' in task) return port.postMessage(sortPacked(task.packed));
    const order = shuffleOrder(task.count, task.key);
    port.postMessage(order, [order.buffer]);
  });
}
