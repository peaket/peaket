// 사건 쓰기의 멱등 재생과, 저장소가 이미 이름 붙여 던진 오류 가리기.
import { problem } from '../domain/investigation.js';
import type { IdempotentWrite, InvestigationStore } from '../domain/ports.js';

/** 같은 키의 커밋된 결과를 지정 확인 뒤에 읽는다. 처음 요청이 아직 처리 중이면 409다 */
export async function caseReplayOf(store: Pick<InvestigationStore, 'findIdempotent'>, idem: IdempotentWrite): Promise<unknown | undefined> {
  const found = await store.findIdempotent(idem);
  if (found.kind === 'reused') throw problem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
  if (found.kind === 'in_progress') throw problem('idempotency-request-in-progress', 409, '같은 요청을 아직 처리하고 있습니다');
  if (found.kind === 'replay') return found.result;
  return undefined;
}

/** 저장소가 이미 이름 붙여 던진 오류인가. 그대로 다시 던진다 */
export const isNamedProblem = (e: unknown): e is { type: string; status: number; message?: string } =>
  e !== null && typeof e === 'object' && 'type' in e && 'status' in e;
