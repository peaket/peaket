// 값 하나 쓰기: 판 표시 읽기 → 키 읽기 → 판정 → 조건 쓰기(ADR-0456 결정 4·5).
// 판 표시를 먼저 읽어야 키를 읽은 뒤 끼어든 쓰기가 조건 실패로 드러난다. 차례를 바꾸면 끼어든 새 판을 옛 판으로 덮는다.
import type { EdgeWriteResponse, Scope } from '../domain/contract.js';
import { type EdgeStore, StoreConflict, StoreFailure } from '../domain/ports.js';
import { decide, type Entry } from '../domain/rules.js';

/** 부딪쳤을 때 다시 쓰는 수 [가정](ADR-0219 결정 2) */
const MAX_REWRITES = 3;
/** 다시 읽기 전에 쉬는 시간의 상한 [가정]. 함께 부딪친 함수들이 같은 때 다시 부딪치지 않게 흩는다 */
const MAX_REWRITE_PAUSE_MS = 20;

export interface WriteInput {
  scope: Scope;
  key: string;
  entry: Entry;
}
export interface WriteOptions {
  now: number;
  /** 저장소 작업 전체(다시 쓰기까지)의 마감. 호출마다 새로 세지 않는다 */
  deadlineMs: number;
  random: () => number;
}
/** attempts는 저장소를 읽기 시작한 바퀴 수다 */
export interface WriteOutcome {
  response: EdgeWriteResponse;
  attempts: number;
}

export async function writeEdgeFlag(store: EdgeStore, input: WriteInput, o: WriteOptions): Promise<WriteOutcome> {
  const abort = new AbortController();
  let attempts = 0;
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<EdgeWriteResponse>((resolve) => {
    timer = setTimeout(() => {
      // 답을 먼저 정한 뒤 보낸 요청을 끊는다
      resolve(unavailable('timeout'));
      abort.abort();
    }, o.deadlineMs);
  });

  const rounds = async (): Promise<EdgeWriteResponse> => {
    while (!abort.signal.aborted) {
      attempts++;
      try {
        return await writeOnce(store, input, o.now, abort.signal);
      } catch (err) {
        if (err instanceof StoreFailure) return unavailable(err.reason);
        if (!(err instanceof StoreConflict)) throw err;
        if (attempts > MAX_REWRITES) return unavailable('conflict');
      }
      await pause(o.random() * MAX_REWRITE_PAUSE_MS);
    }
    return unavailable('timeout');
  };

  try {
    const response = await Promise.race([rounds(), expired]);
    return { response, attempts };
  } finally {
    clearTimeout(timer);
  }
}

async function writeOnce(store: EdgeStore, { scope, key, entry }: WriteInput, now: number, signal: AbortSignal): Promise<EdgeWriteResponse> {
  const revision = await store.revision(signal);
  const stored = await store.read(key, signal);
  switch (decide(scope, stored, entry, now)) {
    case 'newer_stored':
      return { schema: 1, result: 'NEWER_STORED' };
    case 'version_jump':
      return { schema: 1, result: 'REJECTED', reason: 'version_jump' };
    case 'delete':
      await store.delete(key, revision, signal);
      break;
    case 'put':
      await store.put(key, entry.text, revision, signal);
      break;
    case 'keep':
      break;
  }
  return { schema: 1, result: 'WRITTEN' };
}

const unavailable = (reason: Extract<EdgeWriteResponse, { result: 'UNAVAILABLE' }>['reason']): EdgeWriteResponse => ({ schema: 1, result: 'UNAVAILABLE', reason });
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
