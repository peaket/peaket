// 셔플 순번을 워커 스레드 하나에서 정한다(ADR-0624). 셔플은 앞 단계의 결과가 다음 단계를 정해 여러 스레드로 나눌 수 없다.
// 스레드를 믿을 수 없으면(죽음·한도 넘김·틀린 답) 답을 버리고 주 스레드가 같은 식으로 처음부터 정한다. 그래서 느려질 수는 있어도 순번은 같다.
import { Worker } from 'node:worker_threads';
import { inlineOrder, type OrderMaker } from '../domain/ports.js';
import { ORDER_THREAD, type OrderTask } from './order-thread.js';

/** 이보다 적으면 스레드를 띄우는 시간이 더 길다 [가정](머클 루트와 같다) */
const THREAD_MIN_MEMBERS = 4_096;
/** 띄우는 시간까지 든 한도 [가정](머클 루트와 같다) */
const THREAD_TIMEOUT_MS = 5_000;
/** 시험은 빌드하지 않은 원본(.ts)으로, 배포는 dist의 .js로 돈다 */
const THREAD_URL = new URL(import.meta.url.endsWith('.ts') ? './order-thread.ts' : './order-thread.js', import.meta.url);

export interface ThreadOrderOptions {
  threadUrl?: URL;
  timeoutMs?: number;
  /** 주 스레드로 물러날 때 부른다. 그동안 이벤트 루프가 멈추므로 까닭을 남긴다 */
  onFallback?: (f: { members: number; reason: string }) => void;
}

export class ThreadOrderMaker implements OrderMaker {
  constructor(private readonly o: ThreadOrderOptions = {}) {}

  async order(count: number, key: Uint8Array): Promise<Uint32Array> {
    if (count < THREAD_MIN_MEMBERS) return inlineOrder.order(count, key);
    try {
      return await this.#fromThread({ count, key });
    } catch (err) {
      this.o.onFallback?.({ members: count, reason: err instanceof Error ? err.message : String(err) });
      return inlineOrder.order(count, key);
    }
  }

  async #fromThread(task: OrderTask): Promise<Uint32Array> {
    const timeoutMs = this.o.timeoutMs ?? THREAD_TIMEOUT_MS;
    // 환경 값과 실행 인자를 넘기지 않는다: 추적 초기화를 싣지 않고 비밀이 스레드로 가지 않게(thread-root-calculator.ts와 같다)
    const worker = new Worker(this.o.threadUrl ?? THREAD_URL, { workerData: ORDER_THREAD, env: {}, execArgv: [] });
    let timer: NodeJS.Timeout | undefined;
    try {
      const reply = await new Promise<unknown>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`스레드가 ${timeoutMs}ms 안에 답하지 않았다`)), timeoutMs);
        worker.on('message', resolve);
        worker.on('error', reject);
        worker.on('exit', (code) => reject(new Error(`스레드가 답 없이 끝났다(끝 코드 ${code})`)));
        worker.postMessage(task);
      });
      if (!isOrderOf(reply, task.count)) throw new Error('스레드의 답이 모든 자리를 한 번씩 담지 않았다');
      return reply;
    } finally {
      clearTimeout(timer);
      void worker.terminate();
    }
  }
}

/** 0부터 count - 1까지가 한 번씩만 있는가. 아니면 번호를 못 받거나 두 번 받는 사람이 생긴다 */
function isOrderOf(reply: unknown, count: number): reply is Uint32Array {
  if (!(reply instanceof Uint32Array) || reply.length !== count) return false;
  const seen = new Uint8Array(count);
  for (const at of reply) {
    if (at >= count || seen[at] === 1) return false;
    seen[at] = 1;
  }
  return true;
}
