// 업로드 묶음 가르기(offline-gate §6.5 '회차마다 나눠 올리기', ADR-0521 결정 1).
// 서버는 한 묶음에 한 회차만 받고, 토큰의 회차가 기록의 회차와 달라도 거절한다. 예외 통과·확인 스캔은 권한 확인이 따로라
// 그것이 거절돼도 QR 기록이 막히지 않게 묶음을 가른다.
// 서버는 그 권한을 기록을 만든 스캐너 세션으로 보므로, 영영 거절되는 옛 세션의 기록이 새 기록을 막지 않게 세션마다도 가른다.
import type { ScanQueueRecord } from '../../../entities/scan-record/index.ts';

export interface UploadGroup {
  records: ScanQueueRecord[];
  /** 지금 세션의 회차일 때만 참 */
  withToken: boolean;
}

/** 큐 행에 든 ScanEvent 본문. 깨졌으면 undefined */
export function bodyOf(record: ScanQueueRecord): Record<string, unknown> | undefined {
  try {
    return JSON.parse(record.payload) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** 묶음과 묶음 안의 기록은 처음 나온 차례다 */
export function splitUploadGroups(records: readonly ScanQueueRecord[], sessionEventId?: string): UploadGroup[] {
  const groups = new Map<string, UploadGroup>();
  for (const record of records) {
    const { method, scannerSessionId } = bodyOf(record) ?? {};
    const leadOnly = method === 'OVERRIDE' || method === 'VERIFY';
    const key = leadOnly ? `lead:${record.eventId}:${String(scannerSessionId)}` : `scan:${record.eventId}`;
    const group = groups.get(key) ?? { records: [], withToken: record.eventId === sessionEventId };
    group.records.push(record);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * 그 묶음만 거절한 답인가. 참이면 다음 묶음으로 가고, 거짓(연결 끊김·5xx·429·인증·기기 폐기)이면 다음 묶음도 같은 까닭으로
 * 실패하므로 멈춘다.
 */
export function refusedOnlyThisGroup(error: unknown): boolean {
  const { status, type } = (error ?? {}) as { status?: unknown; type?: unknown };
  if (typeof status !== 'number' || status < 400 || status >= 500) return false;
  if (status === 401 || status === 429) return false;
  return type !== 'device-revoked' && type !== 'device-unregistered';
}
