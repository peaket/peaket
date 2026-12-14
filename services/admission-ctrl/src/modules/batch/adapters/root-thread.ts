// 머클 루트의 부분 나무 하나를 세는 작업 스레드(ADR-0459 결정 3, docs/features/queue-admission.md §2 '루트를 공시할 시간').
// thread-root-calculator.ts가 띄운다. 빌드하지 않은 원본(.ts)으로도 바로 실리게 node: 모듈만 가져온다(@peaket/shuffle은 빌드한 dist를 읽는다).
// 그래서 잎·노드의 앞머리 값을 여기 한 번 더 적는다. packages/shuffle의 merkleRoot와 같은 값인지는 test/root-calculator.test.ts가 본다.
import { hash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';

/** workerData가 이 값일 때만 일을 받는다(시험이나 다른 스레드가 파일을 가져오기만 해서는 아무 일도 없다) */
export const ROOT_THREAD = 'peaket-root';
const HASH_BYTES = 32;
const LEAF = 0x00;
const NODE = 0x01;

/** 조각 하나: 정렬한 목록(나눠 쓰는 메모리)의 from번째부터 count명 */
export interface RootPiece {
  sorted: Uint8Array;
  from: number;
  count: number;
}

/** 조각의 답. from은 받은 조각의 값 그대로다(계산기가 다른 조각의 답을 섞지 않게) */
export interface PieceRoot {
  from: number;
  root: Uint8Array;
}

/** 정렬한 목록의 from번째부터 count명(1명 이상)의 머클 루트(RFC 6962) */
export function subtreeRoot(sorted: Uint8Array, from: number, count: number): Uint8Array {
  // 층마다 새로 만들지 않고 버퍼 하나를 앞에서부터 덮어 쓴다. 쓰는 자리는 언제나 읽은 자리의 앞이거나 같다
  const level = new Uint8Array(count * HASH_BYTES);
  const leaf = new Uint8Array(1 + HASH_BYTES);
  leaf[0] = LEAF;
  for (let i = 0; i < count; i++) {
    leaf.set(sorted.subarray((from + i) * HASH_BYTES, (from + i + 1) * HASH_BYTES), 1);
    level.set(hash('sha256', leaf, 'buffer'), i * HASH_BYTES);
  }
  const node = new Uint8Array(1 + 2 * HASH_BYTES);
  node[0] = NODE;
  for (let width = count; width > 1; width = Math.ceil(width / 2)) {
    for (let i = 0; i < width; i += 2) {
      const pair = level.subarray(i * HASH_BYTES, Math.min(i + 2, width) * HASH_BYTES);
      if (pair.length === HASH_BYTES) {
        // 짝이 없는 끝은 그대로 올린다
        level.set(pair, (i / 2) * HASH_BYTES);
        continue;
      }
      node.set(pair, 1);
      level.set(hash('sha256', node, 'buffer'), (i / 2) * HASH_BYTES);
    }
  }
  return level.slice(0, HASH_BYTES);
}

if (parentPort && workerData === ROOT_THREAD) {
  const port = parentPort;
  port.on('message', (p: RootPiece) => port.postMessage({ from: p.from, root: subtreeRoot(p.sorted, p.from, p.count) } satisfies PieceRoot));
}
