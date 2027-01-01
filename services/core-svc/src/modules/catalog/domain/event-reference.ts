// 분석 저장소에 넘기는 회차 기준 자료(docs/features/analytics.md §3.2, ADR-0664). 칸은 브론즈 brz_ref_event·brz_ref_seat_map·brz_ref_reserved_seat와 같다.
// 개인정보는 없다. 파일 이름이 내용을 가리키므로 같은 내용을 두 번 넘기지 않는다.
import { createHash } from 'node:crypto';

/** 오픈 이만큼 전부터 넘긴다. 판매 조건은 이때부터 바뀌지 않는다(§3.2) */
export const EVENT_REFERENCE_LEAD_MS = 30 * 60_000;
/** 공연이 끝난 회차도 마지막 마감(R3, 다음 영업일)이 읽을 수 있게 이만큼은 넘긴다 [가정] */
export const EVENT_REFERENCE_KEEP_MS = 14 * 24 * 60 * 60_000;

export interface EventReference {
  readonly event_id: string;
  readonly production_id: string;
  readonly production_name: string;
  readonly genre: string;
  readonly venue_id: string;
  readonly venue_name: string;
  readonly starts_at: string;
  readonly open_at: string;
  readonly sale_end_at: string;
  readonly seat_count: number;
  readonly sale_policy: string;
  readonly promoter_name: string;
  readonly size_grade: string;
}

export interface SeatReference {
  readonly event_id: string;
  readonly layout_version: number;
  readonly section_id: string;
  readonly section_name: string;
  readonly tier_id: string;
  readonly tier_name: string;
  readonly price: number;
  readonly seat_count: number;
  readonly seat_index_from: number;
  readonly seat_index_to: number;
}

export interface ReferenceFile {
  /** 수집 자리 아래의 경로(마감 실행기 INTAKE_TARGETS의 폴더) */
  readonly path: string;
  readonly body: string;
}

export interface EventReferenceSource {
  /** 판매 승인된 회차 가운데 openBefore 전에 열리고 startsAfter 뒤에 시작하는 것 */
  list(range: { openBefore: Date; startsAfter: Date }): Promise<{ event: EventReference; seats: SeatReference[] }[]>;
}

export interface AnalyticsIntake {
  /** 같은 경로가 이미 있으면 그대로 둔다 */
  put(file: ReferenceFile): Promise<void>;
}

/** 회차의 유보석이 바뀐 기록(purchase-svc). revision은 바뀐 횟수라 클수록 새것이다 */
export interface ReservedSeatHistory {
  readonly eventId: string;
  readonly revision: number;
  readonly changes: readonly { readonly tierId: string; readonly at: string; readonly change: number }[];
}

export interface ReservedSeatHistorySource {
  /** 준 회차를 모두 답한다. 읽지 못하면 던진다 */
  read(eventIds: readonly string[]): Promise<readonly ReservedSeatHistory[]>;
}

const jsonLines = (rows: readonly object[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join('');

/**
 * 유보석 기록 한 판의 파일. 등급이 빈 첫 줄은 늘 든다: 유보한 적이 없는 회차와 기록을 받지 못한 회차를 웨어하우스가 가린다(ADR-0720 결정 5)
 */
export function reservedSeatFile({ eventId: event_id, revision, changes }: ReservedSeatHistory): ReferenceFile {
  const known = { event_id, revision, tier_id: '', changed_at: new Date(0).toISOString(), change: 0 };
  const rows = changes.map(({ tierId, at, change }) => ({ event_id, revision, tier_id: tierId, changed_at: at, change }));
  return { path: `ref-reserved-seat/${event_id}-r${revision}.jsonl`, body: jsonLines([known, ...rows]) };
}

/** 회차 하나의 두 파일. 회차 자료는 내용이 바뀌면 새 파일이 되고, 좌석 자료는 좌석맵 판마다 하나다(같은 판을 두 번 실으면 좌석 수가 두 배로 세어진다) */
export function eventReferenceFiles(event: EventReference, seats: readonly SeatReference[]): ReferenceFile[] {
  const body = jsonLines([event]);
  const digest = createHash('sha256').update(body).digest('hex').slice(0, 16);
  const files = [{ path: `ref-event/${event.event_id}-${digest}.jsonl`, body }];
  const [first] = seats;
  if (first) files.push({ path: `ref-seat-map/${event.event_id}-v${first.layout_version}.jsonl`, body: jsonLines(seats) });
  return files;
}
