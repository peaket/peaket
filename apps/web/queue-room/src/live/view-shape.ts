// 화면을 다시 그릴지 가르는 값. 같으면 숫자만 제자리에서 고쳐 열린 대화상자·초점·낭독을 지킨다(screens/queue.ts updateQueueNumbers).
import type { QueueView } from './controller.ts';

const isBlank = (v: unknown): boolean => v === undefined || v === null || v === false || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * 제자리에서 고칠 수 있는 칸만 뺀다. 넣을 칸을 고르면 새로 생긴 칸이 빠져 화면에 나오지 않는다
 * (로비의 운영 공지가 그랬다, 2027-01-01)
 */
export function viewShapeOf({ ahead, progress: _progress, etaSec: _etaSec, lastSyncAt, appealId: _appealId, ...drawn }: QueueView): string {
  const isOffline = drawn.state === 'offline' || drawn.offline === true;
  const shape = { ...drawn, hasNumber: ahead !== undefined, syncedAt: isOffline ? lastSyncAt : undefined };
  return JSON.stringify(
    Object.entries(shape)
      .filter(([, v]) => !isBlank(v))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}
