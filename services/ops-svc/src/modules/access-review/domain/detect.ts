// 접속기록 매일 이상 탐지 규칙(FR-064, internal-management-plan §4.2, OPS-275)과 이상 건 근거(ADR-0405 결정 3).
// - BULK_DOWNLOAD: DOWNLOAD 한 번의 대상 건수가 1만 이상 [가정]
// - REPEAT_DOWNLOAD: 같은 관리 계정·회차·대상 종류·거른 조건의 DOWNLOAD가 24시간 안 3회 이상 [가정]
// - OFF_HOURS: 근무 일정 밖의 조회·내려받기(일정이 없는 계정은 판단하지 않는다)
// - OUTSIDE_IP: 관제 계정(promoter_id 없음)의 허용 IP 밖 접속지
// - OUT_OF_SCOPE: 권한이 없어 막힌 시도(조사 화면·조치 승인). INV_CASE_VOLUME·INV_EXPORT_VOLUME: 조사 화면의 하루 조회·내보내기 양(계획 §4.2)
// 근거에는 개인정보 원문(접속지 원문·사유·대상 팬 계정)을 넣지 않는다. 접속지는 가린 대역만 남긴다.
import type { AdminDataAccessRow } from '../../audit/index.js';
import { isWithinSchedule, kstClock, maskedNetwork, scheduleFor, type AllowedNetworks, type WorkSchedule } from './policy.js';

const HOUR_MS = 60 * 60 * 1000;

/** 한 번에 1만 건 이상 내려받으면 BULK_DOWNLOAD다([가정], 정본은 위 머리 주석의 계획 §4.2) */
export const BULK_DOWNLOAD_THRESHOLD = 10_000;
/** 같은 조건의 내려받기가 24시간 안에 3회 이상이면 REPEAT_DOWNLOAD다([가정]) */
export const REPEAT_DOWNLOAD_COUNT = 3;
export const REPEAT_DOWNLOAD_WINDOW_MS = 24 * HOUR_MS;
/** 근거에 남기는 접속기록 ID 수 상한 */
export const EVIDENCE_ACCESS_IDS_MAX = 100;
/** 근거에 남기는 가린 대역 수 상한 */
export const EVIDENCE_NETWORKS_MAX = 20;

/** docs/data.md access_finding.rule(0047 CHECK와 같은 여덟) */
export const ACCESS_FINDING_RULE_NAMES = ['REPEAT_DOWNLOAD', 'BULK_DOWNLOAD', 'OFF_HOURS', 'OUTSIDE_IP', 'OUT_OF_SCOPE', 'INV_CASE_VOLUME', 'INV_EXPORT_VOLUME', 'MANUAL_REVIEW'] as const;
export type AccessFindingRuleName = (typeof ACCESS_FINDING_RULE_NAMES)[number];
export type DetectedRule = 'BULK_DOWNLOAD' | 'REPEAT_DOWNLOAD' | 'OFF_HOURS' | 'OUTSIDE_IP' | 'OUT_OF_SCOPE' | 'INV_CASE_VOLUME' | 'INV_EXPORT_VOLUME';
/** 조사 화면에서 하루(KST)에 연 사건·묶음이 이 수를 넘거나, 받은 계정 수 합이 아래 수를 넘으면 INV_CASE_VOLUME다([가정], 계획 §4.2) */
export const INV_CASES_PER_DAY = 30;
export const INV_ACCOUNTS_PER_DAY = 2_000;
/** 증거 묶음을 하루(KST)에 이 수를 넘게 내보내면 INV_EXPORT_VOLUME다([가정], 계획 §4.2) */
export const INV_EXPORTS_PER_DAY = 5;
/** 설정이 있어야 도는 규칙 */
export type PolicyRule = 'OFF_HOURS' | 'OUTSIDE_IP';

/** 이상 건 근거(이상 건 ID·갱신 시각을 뺀 몫) */
export interface EvidenceSummary {
  readonly accessCount: number;
  readonly targetCountTotal: number;
  readonly firstOccurredAtMs: number;
  readonly lastOccurredAtMs: number;
  /** admin_data_access 행 ID, 접근 시각 순 100개까지 */
  readonly accessIds: readonly string[];
  /** OFF_HOURS만: 근무 일정 밖 접근의 KST 시(오름차순) */
  readonly kstHours: readonly number[];
  /** OUTSIDE_IP만: 가린 대역(IPv4 /24, IPv6 /48, 오름차순 20개까지) */
  readonly sourceNetworks: readonly string[];
}

export interface DetectedFinding {
  readonly rule: DetectedRule;
  readonly subjectAccountId: string;
  readonly evidence: EvidenceSummary;
}

const stableValue = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(stableValue);
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, stableValue((v as Record<string, unknown>)[k])]));
  return v;
};

/** 같은 거른 조건인지 가르는 키. JSONB가 키 순서를 바꿔도 같은 값이 된다 */
export function stableFilterKey(filter: Record<string, unknown>): string {
  return JSON.stringify(stableValue(filter));
}

const byTime = (a: AdminDataAccessRow, b: AdminDataAccessRow) => a.occurredAtMs - b.occurredAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 행 묶음의 근거. extras는 규칙별 칸(시간대·대역) */
export function evidenceOf(rows: readonly AdminDataAccessRow[], extras: { kstHours?: boolean; networks?: boolean } = {}): EvidenceSummary {
  const sorted = [...new Map(rows.map((r) => [r.id, r])).values()].sort(byTime);
  if (sorted.length === 0) throw new RangeError('근거 행이 없다');
  return {
    accessCount: sorted.length,
    targetCountTotal: sorted.reduce((n, r) => n + r.targetCount, 0),
    firstOccurredAtMs: sorted[0]!.occurredAtMs,
    lastOccurredAtMs: sorted.at(-1)!.occurredAtMs,
    accessIds: sorted.slice(0, EVIDENCE_ACCESS_IDS_MAX).map((r) => r.id),
    kstHours: extras.kstHours ? [...new Set(sorted.map((r) => kstClock(r.occurredAtMs).hour))].sort((a, b) => a - b) : [],
    sourceNetworks: extras.networks ? [...new Set(sorted.map((r) => maskedNetwork(r.sourceIp)))].sort().slice(0, EVIDENCE_NETWORKS_MAX) : [],
  };
}

const groupBy = (rows: readonly AdminDataAccessRow[]): Map<string, AdminDataAccessRow[]> => {
  const out = new Map<string, AdminDataAccessRow[]>();
  for (const r of rows) out.set(r.adminAccountId, [...(out.get(r.adminAccountId) ?? []), r]);
  return out;
};

const findingsOf = (rule: DetectedRule, rows: readonly AdminDataAccessRow[], extras: Parameters<typeof evidenceOf>[1] = {}): DetectedFinding[] =>
  [...groupBy(rows).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([subjectAccountId, own]) => ({ rule, subjectAccountId, evidence: evidenceOf(own, extras) }));

/**
 * 점검 구간의 DOWNLOAD 행에서 BULK_DOWNLOAD·REPEAT_DOWNLOAD 대상 관리 계정과 근거를 찾는다.
 * BULK는 그 행 자체가 구간(windowFromMs 이후) 안이어야 하고, REPEAT는 24시간 앞을 더 읽어 경계를 걸친 묶음을 세되
 * 세 번째(묶음을 완성한) 행이 구간 안이어야 한다. REPEAT 근거는 조건을 채운 묶음의 행 전부다.
 */
export function detectDownloadFindings(rows: readonly AdminDataAccessRow[], o: { readonly windowFromMs?: number } = {}): readonly DetectedFinding[] {
  const inWindow = (r: AdminDataAccessRow) => o.windowFromMs === undefined || r.occurredAtMs >= o.windowFromMs;
  const downloads = rows.filter((r) => r.action === 'DOWNLOAD');
  const bulk = downloads.filter((r) => inWindow(r) && r.targetCount >= BULK_DOWNLOAD_THRESHOLD);

  const groups = new Map<string, AdminDataAccessRow[]>();
  for (const row of downloads) {
    const key = `${row.adminAccountId}\u0000${row.eventId ?? ''}\u0000${row.targetKind}\u0000${stableFilterKey(row.filter)}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const repeat: AdminDataAccessRow[] = [];
  for (const group of groups.values()) {
    group.sort(byTime);
    for (let i = 0; i + REPEAT_DOWNLOAD_COUNT - 1 < group.length; i++) {
      const last = group[i + REPEAT_DOWNLOAD_COUNT - 1]!;
      if (last.occurredAtMs - group[i]!.occurredAtMs <= REPEAT_DOWNLOAD_WINDOW_MS && inWindow(last)) {
        repeat.push(...group);
        break;
      }
    }
  }
  return [...findingsOf('BULK_DOWNLOAD', bulk), ...findingsOf('REPEAT_DOWNLOAD', repeat)];
}

/** 사건·묶음의 계정을 여는 일(계획 §4.2 INV_CASE_VOLUME이 세는 것) */
const INV_OPEN_WORKS: ReadonlySet<unknown> = new Set(['FRAUD_CLUSTER_GET', 'FRAUD_CASE_GET', 'FRAUD_CASE_APPEALS', 'FRAUD_CASE_GRAPH', 'FRAUD_CASE_STEP_TIMES', 'FRAUD_MEMBER_JOURNEYS', 'FRAUD_RULE_TRIAL_CLUSTERS']);
const KST_OFFSET_MS = 9 * HOUR_MS;

/**
 * 조사 화면 접속기록(target_kind FRAUD_CASE)의 이상 건. 구간(windowFromMs 이후) 행만 본다.
 * - OUT_OF_SCOPE: 권한이 없어 막힌 시도가 하나라도 있으면. 한도를 넘어 막힌 것(RATE_LIMITED)은 세지 않는다
 * - 나머지 둘은 계정·KST 날짜마다 세고, 넘은 날의 행을 근거로 남긴다
 */
export function detectInvestigationFindings(rows: readonly AdminDataAccessRow[], o: { readonly windowFromMs: number }): readonly DetectedFinding[] {
  const own = rows.filter((r) => r.targetKind === 'FRAUD_CASE' && r.occurredAtMs >= o.windowFromMs);
  const allowed = own.filter((r) => r.filter.denied === undefined);
  const overDays = (picked: readonly AdminDataAccessRow[], over: (day: readonly AdminDataAccessRow[]) => boolean): AdminDataAccessRow[] => {
    const days = new Map<string, AdminDataAccessRow[]>();
    for (const r of picked) {
      const key = `${r.adminAccountId}\u0000${Math.floor((r.occurredAtMs + KST_OFFSET_MS) / (24 * HOUR_MS))}`;
      days.set(key, [...(days.get(key) ?? []), r]);
    }
    return [...days.values()].filter(over).flat();
  };
  const opened = overDays(
    allowed.filter((r) => INV_OPEN_WORKS.has(r.filter.work)),
    // 규칙 돌려 보기의 걸린 목록에는 사건이 없다. 계정 수로만 센다
    (day) => new Set(day.map((r) => r.filter.caseId ?? r.filter.clusterId).filter((id) => id !== undefined)).size > INV_CASES_PER_DAY || day.reduce((n, r) => n + r.targetCount, 0) > INV_ACCOUNTS_PER_DAY,
  );
  const exported = overDays(
    // 같은 멱등 키로 다시 받은 것은 새 내보내기가 아니다
    allowed.filter((r) => r.filter.work === 'EVIDENCE_EXPORT' && r.filter.replayed !== true),
    (day) => day.length > INV_EXPORTS_PER_DAY,
  );
  return [...findingsOf('OUT_OF_SCOPE', own.filter((r) => r.filter.denied === 'FORBIDDEN')), ...findingsOf('INV_CASE_VOLUME', opened), ...findingsOf('INV_EXPORT_VOLUME', exported)];
}

export interface PolicyDetectionInput {
  readonly windowFromMs: number;
  readonly schedule: WorkSchedule | null;
  readonly networks: AllowedNetworks | null;
}

/** 근무 일정 밖(OFF_HOURS)·허용 IP 밖(OUTSIDE_IP). 설정이 없는 규칙은 돌리지 않는다. 구간(windowFromMs 이후) 행만 본다 */
export function detectPolicyFindings(rows: readonly AdminDataAccessRow[], o: PolicyDetectionInput): readonly DetectedFinding[] {
  const inWindow = rows.filter((r) => r.occurredAtMs >= o.windowFromMs);
  const out: DetectedFinding[] = [];
  if (o.schedule) {
    const schedule = o.schedule;
    const off = inWindow.filter((r) => {
      const windows = scheduleFor(schedule, r);
      return windows !== undefined && !isWithinSchedule(windows, r.occurredAtMs);
    });
    out.push(...findingsOf('OFF_HOURS', off, { kstHours: true }));
  }
  if (o.networks) {
    const networks = o.networks;
    const outside = inWindow.filter((r) => r.promoterId === null && !networks.allows(r.sourceIp));
    out.push(...findingsOf('OUTSIDE_IP', outside, { networks: true }));
  }
  return out;
}

/** 이번 달 점검자: 계정 ID 순으로 놓고 (연×12 + 월) mod 사람 수번째(ADR-0405 결정 4 [가정]). 없으면 undefined */
export function pickReviewer(reviewerIds: readonly string[], period: string): string | undefined {
  const ids = [...new Set(reviewerIds.map((id) => id.toLowerCase()))].sort();
  if (ids.length === 0) return undefined;
  const [year, month] = period.split('-').map(Number) as [number, number];
  return ids[(year * 12 + month) % ids.length];
}
