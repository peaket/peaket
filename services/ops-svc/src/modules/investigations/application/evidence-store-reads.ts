// 증거 묶음과 외부 게시물이 함께 쓰는 저장소 읽기: 멱등 재생과 회차의 외부 게시물 전부.
import { ProblemError } from '@peaket/platform';
import type { ExternalPostRecord } from '../domain/fraud-evidence.js';
import type { FraudEvidenceStore, IdempotentWrite } from '../domain/ports.js';
import { readAll } from './list-pages.js';

/** 회차의 외부 게시물 전부(최신순). 증거·내보내기에서 일부가 조용히 빠지지 않게 끝까지 읽는다 */
export const postsOf = (store: Pick<FraudEvidenceStore, 'listPosts'>, eventId: string): Promise<ExternalPostRecord[]> => readAll((p) => store.listPosts({ eventId, ...p }));

/** 멱등 키를 본다. 끝난 같은 요청이면 그 결과를, 처음이면 undefined를 준다. 다른 요청에 쓴 키이거나 처리 중이면 던진다 */
export async function replayOf(store: Pick<FraudEvidenceStore, 'findByIdempotent'>, idem: IdempotentWrite): Promise<{ readonly result: unknown } | undefined> {
  const found = await store.findByIdempotent(idem);
  if (found.kind === 'reused') throw new ProblemError({ type: 'idempotency-key-reused' });
  if (found.kind === 'in_progress') throw new ProblemError({ type: 'idempotency-request-in-progress', detail: '같은 요청을 처리 중입니다' });
  return found.kind === 'replay' ? { result: found.result } : undefined;
}
