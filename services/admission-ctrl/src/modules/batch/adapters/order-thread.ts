// 셔플 순번 하나를 정하고 끝나는 워커 스레드(ADR-0624). thread-order-maker.ts가 띄운다.
// 시험에서는 빌드하지 않은 원본(.ts)으로 실리므로 다른 원본 파일을 가져오지 않는다. @peaket/shuffle은 어디서나 빌드한 dist를 읽는다.
import { parentPort, workerData } from 'node:worker_threads';
import { shuffleOrder } from '@peaket/shuffle';

/** workerData가 이 값일 때만 일을 받는다 */
export const ORDER_THREAD = 'peaket-order';

export interface OrderTask {
  count: number;
  key: Uint8Array;
}

if (parentPort && workerData === ORDER_THREAD) {
  const port = parentPort;
  port.once('message', (task: OrderTask) => {
    const order = shuffleOrder(task.count, task.key);
    port.postMessage(order, [order.buffer]);
  });
}
