// 보전 표시 호출. 화면은 이 파일로만 부른다. 까닭과 문서 번호는 본문으로만 보낸다.
import { ensureConsoleApi } from '@/shared/api';
import { holdPageOf, type HoldDraft, type HoldTargetKind, type RetentionHoldView } from './model';

const ops = async () => {
  if (!ensureConsoleApi()) throw new Error('관제 API 주소가 없습니다');
  return import('@peaket/api-client/endpoints/ops');
};

export async function readMe(): Promise<{ accountId: string; role: string }> {
  const { data } = await (await ops()).getMyOpsAuthSession();
  const v = data as { adminAccountId?: string; role?: string };
  return { accountId: v.adminAccountId ?? '', role: v.role ?? '' };
}

export async function listHolds(q: { targetKind?: HoldTargetKind; targetId?: string; cursor?: string } = {}): Promise<{ items: RetentionHoldView[]; nextCursor: string | null }> {
  const page = holdPageOf((await (await ops()).listOpsRetentionHolds({ ...q, limit: 50 })).data);
  if (!page) throw new Error('보전 표시 목록을 읽지 못했습니다');
  return page;
}

/** 같은 내용을 다시 보낼 때는 같은 키를 쓴다. 답이 끊긴 요청이 두 번 걸리지 않게 한다 */
export async function setHold(d: HoldDraft, key: string): Promise<void> {
  await (await ops()).createOpsRetentionHold(
    { targetKind: d.targetKind, targetRef: d.targetRef.trim(), reason: d.reason as never, documentRef: d.documentRef.trim(), note: d.note.trim() },
    { headers: { 'Idempotency-Key': key } },
  );
}
export async function requestRelease(holdId: string, note: string): Promise<void> {
  await (await ops()).createOpsRetentionHoldReleaseRequest(holdId, { note: note.trim() });
}
export async function confirmRelease(holdId: string): Promise<void> {
  await (await ops()).createOpsRetentionHoldReleaseConfirmation(holdId);
}
