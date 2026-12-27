// 이벤트 루프를 오래 막는 계산을 작업 스레드에서 돌린다(ADR-0622).
// - 파드마다 한 번에 하나, 기다리는 일 4개 [가정]. 넘으면 CpuTaskBusy다. 코어를 더 써서 요청 처리와 다투지 않게 한다.
// - 스레드는 일마다 띄우고 끝낸다. 드물게 쓰는 경로라 늘 떠 있을 까닭이 없고, 끝나면 메모리가 돌아온다.
// - 실패해도 주 스레드에서 다시 계산하지 않는다. 시간이나 메모리를 넘긴 계산을 옮겨 오면 파드 전체가 멈춘다.
import { Worker } from 'node:worker_threads';
import { type CpuTaskFailure, CpuTaskBusy, CpuTaskFailed, type CpuTasks, type LayoutReview } from '../domain/cpu-tasks.js';
import { type CpuTask, type CpuTaskReply, type MemberLinesReply, runCpuTask, unpacked } from './cpu-task-run.js';

export const CPU_TASK_MAX_WAITING = 4;
/** 스레드를 띄우는 시간까지 넣은 벽시계 상한 [가정] */
export const CPU_TASK_TIMEOUT_MS = 10_000;
/** 스레드 힙 상한 [가정]. 메인 힙 상한과 더해 컨테이너 메모리 한도를 넘지 않는다 */
export const CPU_TASK_HEAP_MB = 128;

export interface ThreadCpuTasksOptions {
  threadUrl?: URL;
  timeoutMs?: number;
  heapMb?: number;
}

export class ThreadCpuTasks implements CpuTasks {
  readonly #threadUrl: URL;
  readonly #timeoutMs: number;
  readonly #heapMb: number;
  #running = false;
  readonly #waiting: (() => void)[] = [];

  constructor(o: ThreadCpuTasksOptions = {}) {
    this.#threadUrl = o.threadUrl ?? new URL('./cpu-task-thread.js', import.meta.url);
    this.#timeoutMs = o.timeoutMs ?? CPU_TASK_TIMEOUT_MS;
    this.#heapMb = o.heapMb ?? CPU_TASK_HEAP_MB;
  }

  async memberLines(file: Uint8Array) {
    return unpacked((await this.#run({ name: 'member-lines', bytes: file })) as MemberLinesReply);
  }

  async reviewLayout(layoutJson: Uint8Array) {
    return (await this.#run({ name: 'review-layout', bytes: layoutJson })) as LayoutReview;
  }

  async #run(task: CpuTask): Promise<CpuTaskReply> {
    if (this.#running) {
      if (this.#waiting.length >= CPU_TASK_MAX_WAITING) throw new CpuTaskBusy();
      // 앞일이 끝나며 차례를 넘겨준다(#running은 그대로 참이다)
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    } else this.#running = true;
    try {
      return await this.#inThread(task);
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running = false;
    }
  }

  async #inThread(task: CpuTask): Promise<CpuTaskReply> {
    // 환경 값과 실행 인자를 넘기지 않는다: 추적 초기화를 싣지 않고 비밀이 스레드로 가지 않게
    const worker = new Worker(this.#threadUrl, { env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: this.#heapMb } });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<CpuTaskReply>((resolve, reject) => {
        const fail = (reason: CpuTaskFailure) => reject(new CpuTaskFailed(reason));
        timer = setTimeout(() => fail('timeout'), this.#timeoutMs);
        worker.once('message', resolve);
        worker.once('error', (e: Error & { code?: string }) => fail(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'out-of-memory' : 'crashed'));
        worker.once('exit', () => fail('crashed'));
        // 부른 쪽이 바이트를 더 쓰므로 한 벌 베껴 넘긴다
        const bytes = new Uint8Array(task.bytes);
        worker.postMessage({ ...task, bytes }, [bytes.buffer]);
      });
    } finally {
      clearTimeout(timer);
      // 다 끝난 뒤 다음 차례로 넘긴다(스레드 둘의 힙이 겹치지 않게)
      await worker.terminate();
    }
  }
}

/** 스레드 없이 그 자리에서 계산한다(시험과 스레드를 잇지 않은 조립) */
export const inlineCpuTasks: CpuTasks = {
  memberLines: async (file) => unpacked(runCpuTask({ name: 'member-lines', bytes: file }) as MemberLinesReply),
  reviewLayout: async (layoutJson) => runCpuTask({ name: 'review-layout', bytes: layoutJson }) as LayoutReview,
};
