// 진입 컨텍스트의 규칙 값과 토큰 클레임(docs/features/queue-admission.md §3 '첫 구현의 세부', docs/data.md §3).

/** 사전 검증 토큰 수명(15분) */
export const PREVERIFY_TTL_MS = 15 * 60_000;
/** 진입 선점 값 PENDING:{요청 ID}의 수명 10초 [가정](기술 검토 중간-035) */
export const PENDING_TTL_MS = 10_000;
/** 대기 상태 파일 구간의 크기(§4) */
export const SEGMENT_SIZE = 1_000;
/** 오픈 직후 동시 도착 구간 N 2초 [가정](ADR-0041). 회차 일정 사본의 batchWindowMs로 바꿀 수 있다 */
export const OPEN_BATCH_MS = 2_000;
/** 진입 ② 파드별 묶음: 첫 요청부터 모으는 시간과 한 묶음의 최대 건수 [가정](ADR-0179) */
export const NUMBER_BATCH_WINDOW_MS = 2;
export const NUMBER_BATCH_MAX = 500;
/** 칸 떼기 시간 창의 길이 [가정, 운영 측정으로 확정]: 서버 시각을 이 값으로 나눈 창마다 떼는 양을 센다(복제 지연 안에 잃는 번호의 상한을 만든다, ADR-0243) */
export const ARRIVAL_CARVE_WINDOW_MS = 300;
/** 창 하나에서 떼는 번호 수의 상한 [가정, 운영 측정으로 확정]: 평소 칸 3개 9만의 약 1.67배(초당 50만) */
export const ARRIVAL_CARVE_WINDOW_MAX = 150_000;
/** 칸 떼기 속도의 상한(창 상수에서 나온다) */
export const ARRIVAL_CARVE_RATE_MAX_PER_SEC = (ARRIVAL_CARVE_WINDOW_MAX * 1000) / ARRIVAL_CARVE_WINDOW_MS;
/** 장애 전환 뒤 RB-05가 건너뛰는 양의 바탕 값(ADR-0181 결정 4, ADR-0243): ⌈(회차 하나의 진입 상한 초당 20만 건 [가정, NFR-001] + 칸 떼기 상한 초당 50만 건 [가정]) × 복제 지연 p99.9 0.3초 [가정] × 2⌉ = 42만 [가정, 운영 측정으로 확정] */
export const RB05_RATE_MAX_PER_SEC = 200_000;
export const REPLICATION_LAG_P999_MS = 300;
export const RB05_SKIP_BASE = Math.ceil(((RB05_RATE_MAX_PER_SEC + ARRIVAL_CARVE_RATE_MAX_PER_SEC) * REPLICATION_LAG_P999_MS * 2) / 1000);
/** RB-05 복제 확인의 WAIT 한도 [가정](ADR-0186). 붙은 복제본이 이 안에 받지 못하면 다음 RB-05 호출(진입 503의 다시 시도, 리더 1초)이 다시 확인한다 */
export const RB05_CONFIRM_WAIT_MS = 500;
/** RB-05 전 진입의 503 queue-recovering Retry-After(초) [가정] */
export const RECOVERING_RETRY_SEC = 1;
/** 한 회차의 묶음 번호(오픈 직후 하나) */
export const BATCH_NO = 1;
/** 묶음 결과 공개 예정: 구간 끝 + 11초 [가정](비콘 대기 최대 6초 + 게시 5초. drand 일정은 BUILD_ORDER HOT-040) */
export const BATCH_RESULT_DELAY_MS = 11_000;
/** 결과 받기 분산 창(초, ADR-0058) */
export const BATCH_SPREAD_SEC = 8;
/** 묶음 결과 키를 잃어 다시 쓰기를 청한 진입의 Retry-After [가정] */
export const BATCH_REPAIR_RETRY_SEC = 2;
/** 결과 파일을 고르는 토큰 해시 앞자리 수(16진, 파일 4,096개 [가정]) */
export const RESULT_PREFIX_LEN = 3;
/** 판매 종료는 공연 시작 24시간 전(ADR-0064) */
export const SALE_END_BEFORE_START_MS = 24 * 3600_000;
/** 회차 일정 사본·순번 카운터·빠진 번호 기록이 판매 종료 뒤 남는 시간 1일 [가정](docs/data.md §3 q:{event:E}:cfg) */
export const KEEP_AFTER_SALE_END_MS = 24 * 3600_000;

/** 이용자에게 보이는 추가 검증 사유 범주(trust.proto ReasonCategory에서 접두사를 뺀 값, openapi QueueTicket.verificationReason) */
export const REASONS = ['RAPID_REQUESTS', 'DEVICE_HISTORY', 'NETWORK', 'INTERACTION', 'HUMAN_CHECK', 'SHARED_PATTERN'] as const;
export type ReasonCategory = (typeof REASONS)[number];

/** 사전 검증 토큰 클레임 */
export interface PreverifyClaims {
  /** 회차 */
  e: string;
  /** 계정 ID */
  a: string;
  /** 기기 식별값(없으면 빈 문자열) */
  d: string;
  /** 최초 발급 시각(갱신해도 그대로) */
  i0: number;
  iat: number;
  exp: number;
  /** 여정 ID(UUIDv7, 갱신해도 그대로) */
  jny: string;
  /** 추가 검증 필요면 사유 범주 */
  vr?: ReasonCategory;
  /** 위험 판정을 받지 못해 사람 확인을 보류함(docs/features/bot-defense.md §11.2) */
  hd?: true;
}

/** 대기표 클레임. 발급 시각을 넣지 않아 같은 요청 ID의 재시도가 같은 문자열(같은 해시)을 받는다 */
export interface TicketClaims {
  e: string;
  a: string;
  d: string;
  /** 번호 */
  s: number;
  /** 세대 */
  g: number;
  /** 구간 */
  seg: number;
  /** 진입 요청 ID */
  rq: string;
  jny: string;
  vr?: ReasonCategory;
}

/** 판매 자격 명단 키 모양(ADR-0265 결정 6) */
export const ELIG_LIST_KEY = /^[a-z0-9-]{3,32}$/;
/** 공연 하나의 명단 키 상한 [가정](단계 요약 상한, ADR-0265 결정 6) */
export const MAX_ELIG_LISTS = 10;
/** 회차 하나의 진입 자격 창 상한 [가정](ADR-0265 결정 6) */
export const MAX_ELIG_GATES = 10;

/** 회차 일정 사본의 진입 자격 창 하나(ADR-0265 결정 1·6) */
export interface EligibilityGate {
  fromMs: number;
  toMs: number;
  lists: string[];
}

/** 회차 일정 사본의 판매 자격 설정: 창 없음, 창 있음(명단 키는 유효한 사본만), 모양 틀림(닫힌 쪽) */
export type EligibilityConfig = { kind: 'NONE' } | { kind: 'GATED'; gates: EligibilityGate[]; lists: string[] } | { kind: 'INVALID' };

/** 회차 일정·정렬 설정 사본(q:{event:E}:cfg) */
export interface EventSchedule {
  opensAtMs: number;
  startsAtMs: number;
  lobbyShuffle: boolean;
  openBatch: boolean;
  /** 오픈 직후 묶음 구간 길이(밀리초, 없으면 OPEN_BATCH_MS) */
  batchWindowMs?: number;
  /** 그 회차의 지금 좌석맵 판 번호(게시한 판, 1 ~ 2^32 − 1). 대기 상태 파일의 seatmapLayoutPath를 만든다. 없으면 그 칸을 뺀다(HOT-011, ADR-0219 결정 7) */
  layoutVersion?: number;
  /** 오픈 전 로비를 여는 분(0~60, 없으면 LOBBY_DEFAULT_MINUTES [가정]) */
  lobbyMinutes?: number;
  /** 판매 자격 창과 후보 명단 키(없으면 창 없음). 모양이 틀리면 INVALID(로비·진입을 모두 막는다, ADR-0265 결정 5·6) */
  eligibility?: EligibilityConfig;
  /** 추가 오픈 앞에 새 입장을 멈추는 구간 [holdFromMs, opensAtMs)(ADR-0707). 지난 구간은 뜻이 없다. 진입은 이 구간에도 받는다 */
  extraOpen?: { holdFromMs: number; opensAtMs: number };
}

/** 추가 오픈을 앞두고 입장을 멈춘 때면 그 추가 오픈 시각. 멈추는 일은 admission-ctrl 리더가 같은 구간으로 한다 */
export const heldUntilExtraOpen = (s: Pick<EventSchedule, 'extraOpen'>, atMs: number): number | undefined =>
  s.extraOpen !== undefined && atMs >= s.extraOpen.holdFromMs && atMs < s.extraOpen.opensAtMs ? s.extraOpen.opensAtMs : undefined;

/** 판정 시각의 판매 자격: 창 없음, 창 안(합친 명단 키), 설정 틀림 */
export function eligibilityAt(s: Pick<EventSchedule, 'eligibility'>, atMs: number): EligibilityConfig {
  const c = s.eligibility ?? { kind: 'NONE' };
  if (c.kind !== 'GATED') return c;
  const gates = c.gates.filter((g) => g.fromMs <= atMs && atMs < g.toMs);
  if (gates.length === 0) return { kind: 'NONE' };
  return { kind: 'GATED', gates, lists: [...new Set(gates.flatMap((g) => g.lists))].sort() };
}

/** 입장 토큰 `lst`의 후보 명단 키(eligLists와 모든 창 lists의 합). 설정이 틀리면 undefined(싣지 않는다), 창·명단이 없으면 빈 배열 */
export function candidateEligibilityLists(s: Pick<EventSchedule, 'eligibility'>): string[] | undefined {
  const c = s.eligibility ?? { kind: 'NONE' };
  if (c.kind === 'INVALID') return undefined;
  if (c.kind === 'NONE') return [];
  return [...new Set([...c.lists, ...c.gates.flatMap((g) => g.lists)])].sort();
}

const listKeys = (v: unknown): string[] | null => {
  if (!Array.isArray(v) || v.length > MAX_ELIG_LISTS) return null;
  const out: string[] = [];
  for (const k of v) {
    if (typeof k !== 'string' || !ELIG_LIST_KEY.test(k) || out.includes(k)) return null;
    out.push(k);
  }
  return out;
};
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const intAt = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);

/**
 * q:{event:E}:cfg의 eligGates·eligLists 모양을 읽는다(ADR-0265 결정 6). 둘 다 없으면 창 없음.
 * 모양이 틀리면 INVALID이고, queue-svc는 그 회차의 로비·진입을 모두 403으로 막는다(열린 쪽으로 버리지 않는다)
 */
export function parseEligibility(rawGates: string | undefined, rawLists: string | undefined): EligibilityConfig {
  if (rawGates === undefined && rawLists === undefined) return { kind: 'NONE' };
  let gatesRaw: unknown = [];
  let listsRaw: unknown = [];
  try {
    gatesRaw = rawGates === undefined ? [] : JSON.parse(rawGates);
    listsRaw = rawLists === undefined ? [] : JSON.parse(rawLists);
  } catch {
    return { kind: 'INVALID' };
  }
  if (!Array.isArray(gatesRaw) || gatesRaw.length > MAX_ELIG_GATES) return { kind: 'INVALID' };
  const gates: EligibilityGate[] = [];
  for (const g of gatesRaw) {
    if (!isPlainObject(g)) return { kind: 'INVALID' };
    const keys = Object.keys(g).sort();
    if (keys.length !== 3 || keys[0] !== 'fromMs' || keys[1] !== 'lists' || keys[2] !== 'toMs') return { kind: 'INVALID' };
    const fromMs = intAt(g.fromMs);
    const toMs = intAt(g.toMs);
    const lists = listKeys(g.lists);
    if (fromMs === null || toMs === null || fromMs >= toMs || lists === null) return { kind: 'INVALID' };
    gates.push({ fromMs, toMs, lists });
  }
  const lists = listKeys(listsRaw);
  if (lists === null) return { kind: 'INVALID' };
  const union = new Set([...lists, ...gates.flatMap((g) => g.lists)]);
  if (union.size > MAX_ELIG_LISTS) return { kind: 'INVALID' };
  return { kind: 'GATED', gates, lists };
}

/** 참가 토큰 클레임(종류 문자열 PEAKET-lobby-v1, ADR-0231 결정 2). 만료 칸은 두지 않는다(q:dup과 셔플 결과가 판매 종료까지 남는다) */
export interface LobbyClaims {
  e: string;
  a: string;
  d: string;
  iat: number;
  jny: string;
  /** OPS-190 사람별 대기 원장의 queueEntryId를 입장 확정 때 다시 만드는 값. 참가 요청 하나의 ID다 */
  rq?: string;
  vr?: ReasonCategory;
  hd?: true;
}

/** 로비를 여는 분의 처음 값 10분 [가정](POL-003, ADR-0231 결정 4) */
export const LOBBY_DEFAULT_MINUTES = 10;
/** 셔플 결과 게시 목표 5초 [가정, Q-T6에서 확정](ADR-0231 결정 8) */
export const SHUFFLE_PUBLISH_MS = 5_000;
/** 묶음 커밋을 공시해 두는 시각: 오픈 10분 전(§3 '동시 도착 구간 묶음') */
export const COMMIT_BATCH_LEAD_MS = 10 * 60_000;
/** 공시 일꾼이 때보다 앞서 쓰는 여유 30초와 도는 간격 5초 [가정](ADR-0231 결정 6) */
export const COMMIT_EARLY_MS = 30_000;
export const COMMIT_SWEEP_MS = 5_000;
/** 로비 입장 버튼 퍼뜨리기 창 60초(§2 '로비 참가 퍼뜨리기') */
export const LOBBY_UNLOCK_SPREAD_MS = 60_000;

export const lobbyOpensAtOf = (s: Pick<EventSchedule, 'opensAtMs' | 'lobbyMinutes'>): number => s.opensAtMs - (s.lobbyMinutes ?? LOBBY_DEFAULT_MINUTES) * 60_000;
/** 공시 일꾼이 그 회차의 구간을 만들기 시작하는 시각 */
export const commitDueAtOf = (s: Pick<EventSchedule, 'opensAtMs' | 'lobbyMinutes'>): number =>
  s.opensAtMs - Math.max((s.lobbyMinutes ?? LOBBY_DEFAULT_MINUTES) * 60_000, COMMIT_BATCH_LEAD_MS) - COMMIT_EARLY_MS;

/** 그 회차 좌석맵 파일의 경로(docs/frontend.md §4.2.2, 대기 상태 파일과 입장 확정 응답이 같은 값을 쓴다). 판 번호가 없으면 없다 */
export const seatmapLayoutPathOf = (eventId: string, schedule: Pick<EventSchedule, 'layoutVersion'>): string | undefined =>
  schedule.layoutVersion !== undefined ? `/v1/events/${encodeURIComponent(eventId)}/seatmap-layouts/${schedule.layoutVersion}.json` : undefined;

/** 대기열 Redis를 잠시 쓸 수 없다(마감 초과·연결 끊김·클러스터 재구성·장애 전환 중). 받는 층이 503과 Retry-After로 답한다 */
export class QueueStoreUnavailable extends Error {
  constructor(cause?: unknown) {
    super('대기열 Redis를 잠시 쓸 수 없다', { cause });
    this.name = 'QueueStoreUnavailable';
  }
}

/** 구간 번호: 구간 0이 1~1,000번(§4) */
export const segmentOf = (seq: number): number => Math.floor((seq - 1) / SEGMENT_SIZE);
export const saleEndOf = (s: EventSchedule): number => s.startsAtMs - SALE_END_BEFORE_START_MS;
/** 묶음 구간 끝 */
export const batchCloseAtOf = (s: EventSchedule): number => s.opensAtMs + (s.batchWindowMs ?? OPEN_BATCH_MS);
/** 구간의 목록을 고정하는 시각: 로비는 오픈, 묶음은 구간 끝(ADR-0231 결정 7) */
export const fixAtOf = (s: EventSchedule, group: 'lobby' | number): number => (group === 'lobby' ? s.opensAtMs : batchCloseAtOf(s));
/** 회차 단위 키의 만료 시각 */
export const keepUntilOf = (s: EventSchedule): number => saleEndOf(s) + KEEP_AFTER_SALE_END_MS;

/** 도착 시각 쿠키 수명 10분 [가정](ADR-0053 결정 2) */
export const ARRIVAL_COOKIE_TTL_MS = 600_000;
/** 도착 시각이 지금보다 앞설 수 있는 시간 5초 [가정](엣지 시계 차이, ADR-0223) */
export const ARRIVAL_FUTURE_MS = 5_000;
/** 도착 시각 칸 100ms [가정](docs/features/queue-admission.md §9) */
export const ARRIVAL_SLOT_MS = 100;
/** 칸을 닫는 시간: 칸 끝 + 20초 [가정]. 다시 보내기 최댓값(15초 × 1.2 = 18초)과 왕복 여유를 덮는다(ADR-0223) */
export const ARRIVAL_CLOSE_AFTER_MS = 20_000;
/** 첫 칸 크기: 회차 하나의 진입 상한 초당 20만 건 × 0.1초 × 1.5 [가정](ADR-0181처럼 상한을 쓴다, ADR-0223 결정 6) */
export const ARRIVAL_SLOT_INITIAL = 30_000;
/** 작은 칸의 크기 [가정](ADR-0724): 처음 열 때와 쉬었다 다시 열 때 함께 떼는 바로 앞 ARRIVAL_NEAR_SLOTS칸, 한가할 때 아무도 오지 않은 사이 칸 */
export const ARRIVAL_QUIET_SIZE = 100;
/** 그보다 더 앞의 열린 칸(많아야 240개)의 크기 [가정](ADR-0724). 그때 사람이 많이 왔다면 1초 안에 누군가 다시 요청해 먼저 열렸을 것이라 더 작게 둔다 */
export const ARRIVAL_FAR_SIZE = 10;
/** 처음 연 칸의 '바로 앞'으로 보는 칸 수(1초) [가정](ADR-0724) */
export const ARRIVAL_NEAR_SLOTS = 10;
/** 한가하다고 보는 선 [가정](ADR-0724): 직전 100칸 가운데 가장 많이 쓴 칸의 번호 수 + 이 호출의 쿠키 요청 수가 이보다 적다 */
export const ARRIVAL_QUIET_USED_MAX = 20;
/** 처음 칸부터 첫 크기를 쓰는 칸 수이자, 그 뒤 크기를 보는 직전 칸 수(10초) [가정] */
export const ARRIVAL_WINDOW_SLOTS = 100;
/** 한 Lua에서 떼는 번호 수의 상한 [가정]. 창 상한(ARRIVAL_CARVE_WINDOW_MAX) 이하여야 몫이 남은 창에서 한 호출의 첫 칸을 뗄 수 있다. 복제 지연 안에 잃는 양의 상한은 시간 창이 만든다(ADR-0223 결정 6, ADR-0243) */
export const ARRIVAL_CARVE_MAX = 100_000;

/** 도착 시각 쿠키 이름(__Host-: Domain 없음·Path=/·Secure, ASVS v5.0.0-3.3.3) */
export const ARRIVAL_COOKIE_NAME = '__Host-peaket_arr';
/** 엣지가 Degraded인데 서명 없이 원본으로 보낸 요청에 다는 머리. 값 unsigned(바깥이 보낸 같은 머리는 엣지가 지운다, ADR-0223) */
export const ARRIVAL_UNSIGNED_HEADER = 'x-peaket-arrival';

/** 최초 방문 쿠키 이름(__Host-: Domain 없음·Path=/·Secure, ASVS v5.0.0-3.3.3) */
export const FIRST_VISIT_COOKIE_NAME = '__Host-peaket_fv';
/** 발급 시각이 지금보다 이만큼 넘게 앞서면 없는 것으로 본다 [가정](도착 시각 쿠키와 같은 값) */
export const FIRST_VISIT_FUTURE_MS = 5_000;
/** 쿠키 수명 1년 [가정, wbs 3.2.1에서 확정]에 하루를 더한 값. 넘으면 없는 것으로 본다 */
export const FIRST_VISIT_MAX_AGE_MS = 366 * 86_400_000;

/** Cookie 머리에서 쿠키 값 하나를 찾는다(같은 이름이 여럿이면 앞의 것). 없으면 undefined */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const t = part.trim();
    if (t.startsWith(prefix)) return t.slice(prefix.length);
  }
  return undefined;
}

/** 도착 시각 칸 번호(엣지가 찍은 시각의 100ms 칸) */
export const arrivalSlotOf = (arrivalMs: number): number => Math.floor(arrivalMs / ARRIVAL_SLOT_MS);

/** 사람 키(q:dup)에 든 기록(docs/data.md §3, ADR-0233). value는 읽은 값 그대로이고, plain은 취소 중 표시를 벗긴 원래 기록이다 */
export type HeldRecord = { value: string; plain: string; requestId: string } & ({ kind: 'NUMBER'; seq: number; gen: number; ticketHash?: string } | { kind: 'BATCH'; tokenHash: string } | { kind: 'LOBBY'; tokenHash: string });

const HELD_NUMBER = /^(\d+):(\d+):([^:]+):[^:]*:[^:]*(?::([0-9a-f]*))?$/;
const HELD_BATCH = /^BATCH:1:([0-9a-f]+):([^:]+):[^:]*:[^:]*$/;
const HELD_LOBBY = /^LOBBY:([0-9a-f]+):([^:]+)$/;
const HELD_LEAVING = /^LEAVING:[^:]+:(.+)$/;

/** 사람 키의 값을 읽는다. 선점 값(PENDING), 취소 표지(LEFT), 모르는 모양이면 null */
export function parseHeld(value: string): HeldRecord | null {
  const plain = HELD_LEAVING.exec(value)?.[1] ?? value;
  const n = HELD_NUMBER.exec(plain);
  if (n) return { kind: 'NUMBER', value, plain, requestId: n[3]!, seq: Number(n[1]), gen: Number(n[2]), ...(n[4] ? { ticketHash: n[4] } : {}) };
  const b = HELD_BATCH.exec(plain);
  if (b) return { kind: 'BATCH', value, plain, requestId: b[2]!, tokenHash: b[1]! };
  const l = HELD_LOBBY.exec(plain);
  return l ? { kind: 'LOBBY', value, plain, requestId: l[2]!, tokenHash: l[1]! } : null;
}

/** 취소 중 표지(그 기록을 취소가 잡았다) */
export const leavingOf = (r: HeldRecord): string => `LEAVING:${r.requestId}:${r.plain}`;
/** 취소 끝 표지(같은 요청 ID의 재전송을 '취소됨'으로 답한다) */
export const leftOf = (r: HeldRecord): string => `LEFT:${r.requestId}`;

/** 전체 범위 제어 상태의 회차 자리(q:{event:PLATFORM}:notice, docs/data.md §3) */
export const PLATFORM_SCOPE = 'PLATFORM';
