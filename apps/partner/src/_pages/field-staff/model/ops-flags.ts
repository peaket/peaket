// SCR-037 이상 표시(flags) 응답을 화면 줄로 옮긴다(openapi GateFlagPage).
import { isoOf, isRecord, kstClockOf, NO_SOURCE, textOf } from './ops-read';
import type { OpsFlagRow } from './ops-view';

/** 서버가 붙이는 여덟 가지와 그 뜻(offline-gate §7.1 판정 표) */
export const FLAG_KINDS = {
  DUPLICATE: { label: '중복 입장', meaning: "같은 티켓이 두 번 들어왔습니다. '동시'는 다른 스캐너의 입장을 아직 모르던 때, '알고도 통과'는 알고 있던 때의 기록입니다." },
  NO_EXIT: { label: '퇴장 기록 없음', meaning: '재입장 허용 회차에서 퇴장 스캔 없이 다시 들어왔습니다.' },
  AFTER_CANCEL: { label: '취소 뒤 입장', meaning: '취소를 접수한 티켓이 들어왔습니다. 연결이 끊긴 스캐너에서 생깁니다.' },
  OUT_OF_SESSION: { label: '세션 밖 기록', meaning: '스태프의 권한 시간이 아닌 때에 찍은 기록입니다.' },
  AFTER_CLOSE: { label: '마감 뒤 도착', meaning: '입장 기록을 마감한 뒤에 올라온 기록입니다.' },
  TIME_UNCERTAIN: { label: '시각 불확실', meaning: '스캐너의 시계가 서버와 2분 넘게 달라 찍은 시각을 믿기 어렵습니다.' },
  OVERRIDE_REVIEW: { label: '예외 통과 사후 검토', meaning: '현장 책임자가 예외로 들여보낸 기록입니다. 입장 기록을 마감한 뒤 PEAKET 고객지원 담당자가 정상인지 부적정인지 검토합니다.' },
  STALE_VERSION: { label: '낡은 목록으로 판정', meaning: '양도나 재발급으로 바뀐 옛 QR을 통과시켰거나, 오래 동기화하지 못한 목록으로 판정했습니다.' },
} as const satisfies Record<string, { label: string; meaning: string }>;

const isFlagKind = (kind: string): kind is keyof typeof FLAG_KINDS => Object.hasOwn(FLAG_KINDS, kind);

const FLAG_STATUS: Record<string, { result: string; badge: string }> = {
  OPEN: { result: '미처리', badge: 'badge badge-warning' },
  OK: { result: '정상 확인', badge: 'badge badge-success' },
  SUSPECT: { result: '부정 의심', badge: 'badge badge-danger' },
  UNDETERMINED: { result: '판단 불가', badge: 'badge' },
};

/** 예외 통과는 부정을 가리는 것이 아니라 들여보낸 판단이 맞았는지 본다 */
const OVERRIDE_RESULT: Record<string, string> = { OK: '정상', SUSPECT: '부적정' };

function flagResultOf(kind: string | null, status: string | null): Pick<OpsFlagRow, 'result' | 'badge'> {
  const view = status !== null && Object.hasOwn(FLAG_STATUS, status) ? FLAG_STATUS[status] : undefined;
  if (status === null || !view) return { result: NO_SOURCE, badge: 'badge badge-outline' };
  return { ...view, result: (kind === 'OVERRIDE_REVIEW' ? OVERRIDE_RESULT[status] : undefined) ?? view.result };
}

function flagKindOf(kind: string | null, awareness: string | null): string {
  if (kind === null) return NO_SOURCE;
  if (kind === 'DUPLICATE' && awareness === 'CONCURRENT') return '중복 입장(동시)';
  if (kind === 'DUPLICATE' && awareness === 'KNOWN') return '중복 입장(알고도 통과)';
  return isFlagKind(kind) ? FLAG_KINDS[kind].label : kind;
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
    const seat = textOf(item.seatLabel) ?? '좌석 표시 없음';
    rows.push({
      key: flagId,
      seat,
      kind: flagKindOf(textOf(item.kind), textOf(item.awareness)),
      at: kstClockOf(createdAt) ?? NO_SOURCE,
      ...flagResultOf(textOf(item.kind), textOf(item.status)),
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
