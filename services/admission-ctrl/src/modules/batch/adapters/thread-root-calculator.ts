// 머클 루트를 작업 스레드로 나눠 세는 계산기(ADR-0459 결정 3, docs/features/queue-admission.md §2 '루트를 공시할 시간').
// 정렬한 목록을 2의 거듭제곱 크기로 잘라 스레드가 하나씩 가져가고, 부분 루트를 조각 차례로 합친다. 스레드는 일마다 띄우고 끝낸다.
// 스레드 하나라도 믿을 수 없으면(죽음·한도 넘김·틀린 길이) 받은 답을 모두 버리고 주 스레드가 처음부터 센다. 그래서 느려질 수는 있어도 틀린 루트는 나가지 않는다.
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { foldRoots } from '@peaket/shuffle';
import { HASH_BYTES, inlineRoots, type RootCalculator, type RootCount, type RootFallback } from '../domain/ports.js';
import { type PieceRoot, ROOT_THREAD, type RootPiece } from './root-thread.js';

/** 이보다 적으면 스레드를 띄우는 시간이 더 길다 [가정] */
const THREAD_MIN_MEMBERS = 4_096;
/** 조각 하나의 인원. 2의 거듭제곱이어야 RFC 6962의 나누는 자리와 같다 */
const PIECE_MEMBERS = 16_384;
const MAX_THREADS = 4;
/** 스레드들의 답을 기다리는 한도 [가정] */
const THREAD_TIMEOUT_MS = 5_000;
/** 시험은 빌드하지 않은 원본(.ts)으로, 배포는 dist의 .js로 돈다 */
const THREAD_URL = new URL(import.meta.url.endsWith('.ts') ? './root-thread.ts' : './root-thread.js', import.meta.url);

export interface ThreadRootOptions {
  threadUrl?: URL;
  maxThreads?: number;
  timeoutMs?: number;
}

type Pieces = { kind: 'done'; roots: Uint8Array[] } | { kind: 'failed'; fallback: RootFallback; reason: string };

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class ThreadRootCalculator implements RootCalculator {
  readonly #threadUrl: URL;
  readonly #maxThreads: number;
  readonly #timeoutMs: number;

  constructor(o: ThreadRootOptions = {}) {
    this.#threadUrl = o.threadUrl ?? THREAD_URL;
    this.#maxThreads = o.maxThreads ?? MAX_THREADS;
    this.#timeoutMs = o.timeoutMs ?? THREAD_TIMEOUT_MS;
  }

  async root(sorted: Uint8Array): Promise<RootCount> {
    const members = sorted.byteLength / HASH_BYTES;
    if (members < THREAD_MIN_MEMBERS) return inlineRoots.root(sorted);
    const pieces = Array.from({ length: Math.ceil(members / PIECE_MEMBERS) }, (_, i): RootPiece => ({ sorted, from: i * PIECE_MEMBERS, count: Math.min(PIECE_MEMBERS, members - i * PIECE_MEMBERS) }));
    // 리더 루프가 도는 주 스레드 몫으로 코어 하나를 남긴다
    const threads = Math.min(this.#maxThreads, Math.max(1, availableParallelism() - 1), pieces.length);
    const counted = await this.#countPieces(pieces, threads);
    if (counted.kind === 'done') return { root: foldRoots(counted.roots), threads };
    return { ...(await inlineRoots.root(sorted)), fallback: counted.fallback, fallbackReason: counted.reason };
  }

  /** 스레드마다 조각을 하나씩 주고 답이 오면 다음 조각을 준다. 모두 세거나 하나라도 실패하면 스레드를 모두 끝내고 답한다 */
  #countPieces(pieces: readonly RootPiece[], threads: number): Promise<Pieces> {
    return new Promise((resolve) => {
      const workers: Worker[] = [];
      // 답이 오는 차례는 정해지지 않으므로 조각의 자리에 넣는다
      const roots = new Array<Uint8Array>(pieces.length);
      let next = 0;
      let left = pieces.length;
      let settled = false;
      const settle = (result: Pieces): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        for (const w of workers) void w.terminate();
        resolve(result);
      };
      const fail = (fallback: RootFallback, reason: string): void => settle({ kind: 'failed', fallback, reason });
      const timer = setTimeout(() => fail('timeout', `스레드가 ${this.#timeoutMs}ms 안에 다 세지 못했다`), this.#timeoutMs);

      const run = (worker: Worker): void => {
        let at = -1;
        const giveNext = (): void => {
          if (next >= pieces.length) return;
          at = next++;
          worker.postMessage(pieces[at]);
        };
        worker.on('message', (reply: Partial<PieceRoot> | undefined) => {
          if (settled) return;
          if (reply?.from !== pieces[at]!.from || !(reply.root instanceof Uint8Array) || reply.root.byteLength !== HASH_BYTES) return fail('reply', `조각 ${at}의 답의 모양이 틀렸다`);
          roots[at] = reply.root;
          left -= 1;
          if (left === 0) return settle({ kind: 'done', roots });
          giveNext();
        });
        // 던진 스레드는 error 뒤에 exit도 낸다. 먼저 온 error의 글이 까닭으로 남는다
        worker.on('error', (err: unknown) => fail('exit', errorText(err)));
        worker.on('exit', (code) => fail('exit', `스레드가 오류 없이 끝났다(끝 코드 ${code})`));
        giveNext();
      };
      try {
        for (let i = 0; i < threads; i++) {
          // 환경 값과 실행 인자를 넘기지 않는다: 추적 초기화를 싣지 않고 비밀이 스레드로 가지 않게(core-svc seatmap-worker/pool.ts와 같다)
          const worker = new Worker(this.#threadUrl, { workerData: ROOT_THREAD, env: {}, execArgv: [] });
          workers.push(worker);
          run(worker);
        }
      } catch (err) {
        fail('exit', errorText(err));
      }
    });
  }
}
