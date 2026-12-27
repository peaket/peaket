// SCR-037 이상 표시(flags) 응답을 화면 줄로 옮긴다(openapi GateFlagPage).
import { isoOf, isRecord, kstClockOf, NO_SOURCE, textOf } from './ops-read';
import type { OpsFlagRow } from './ops-view';

const FLAG_KIND: Record<string, string> = {
  DUPLICATE: '중복 입장',
  NO_EXIT: '퇴장 기록 없음',
  AFTER_CANCEL: '취소 뒤 입장',
  OUT_OF_SESSION: '세션 밖 기록',
  AFTER_CLOSE: '마감 뒤 도착',
  TIME_UNCERTAIN: '시각 불확실',
  OVERRIDE_REVIEW: '예외 통과 사후 검토',
  STALE_VERSION: '낡은 판',
};

const FLAG_STATUS: Record<string, { result: string; badge: string }> = {
  OPEN: { result: '미처리', badge: 'badge badge-warning' },
  OK: { result: '정상 확인', badge: 'badge badge-success' },
  SUSPECT: { result: '부정 의심', badge: 'badge badge-danger' },
  UNDETERMINED: { result: '판단 불가', badge: 'badge' },
};

function flagKindOf(kind: string | null, awareness: string | null): string {
  if (kind === null) return NO_SOURCE;
  if (kind === 'DUPLICATE' && awareness === 'CONCURRENT') return '중복 입장(동시)';
  if (kind === 'DUPLICATE' && awareness === 'KNOWN') return '중복 입장(알고도 통과)';
  return FLAG_KIND[kind] ?? kind;
}

/** flags 응답 → 화면 줄과 다음 커서. 모양이 계약과 다르면 null(화면은 오류로 보인다) */
export function flagPageOf(raw: unknown): { rows: OpsFlagRow[]; nextCursor: string | null } | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  const rows: OpsFlagRow[] = [];
  for (const item of raw.items) {
    if (!isRecord(item)) return null;
    const flagId = textOf(item.flagId);
    const createdAt = isoOf(item.createdAt);
    // 계약에서 선택 칸이지만 서버는 늘 싣는다. 빠진 줄을 조용히 버리면 '이상 표시 없음'으로 잘못 보인다
    if (flagId === null || createdAt === null) return null;
    const status = textOf(item.status);
    const view = status === null ? null : FLAG_STATUS[status];
    const seat = textOf(item.seatLabel) ?? '좌석 표시 없음';
    rows.push({
      key: flagId,
      seat,
      kind: flagKindOf(textOf(item.kind), textOf(item.awareness)),
      at: kstClockOf(createdAt) ?? NO_SOURCE,
      result: view?.result ?? NO_SOURCE,
      badge: view?.badge ?? 'badge badge-outline',
    });
  }
  return { rows, nextCursor: textOf(raw.nextCursor) };
}

/** 커서 '더 보기'로 이어 붙일 때 같은 flagId를 두 번 그리지 않는다 */
export function mergeFlagRows(prev: readonly OpsFlagRow[], next: readonly OpsFlagRow[]): OpsFlagRow[] {
  const seen = new Set(prev.map((r) => r.key));
  const merged = [...prev];
  for (const row of next) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    merged.push(row);
  }
  return merged;
}
