// 묶음 게시 컨텍스트의 포트: 대기열 Redis의 묶음 기록, 시드·비콘, 결과 파일(docs/features/queue-admission.md §3 '묶음의 첫 구현'). 구간은 동시 도착 묶음(1)과 로비(lobby)다(HOT-040, ADR-0231).
import { merkleRoot, type ShuffleGroup, shuffleOrder, sortPacked } from '@peaket/shuffle';

export type { ShuffleGroup };

/** 닫힘 표시 batch_done의 {batchNo} 값 {첫 번호}:{크기}:{세대} */
export interface ClosedBatch {
  first: number;
  size: number;
  gen: number;
}

export interface BatchEntry {
  tokenHash: string;
  seq: number;
}

/** 게시 표시: 게시 시각 pub:{n}, 머클 루트 root:{n}, queue-svc가 결과 키를 잃은 참가자를 보고 쓴 다시 쓰기 표시 repair:{n}(처음 청한 시각) */
export interface PublishedBatch {
  atMs: number;
  root: string | null;
  repairAtMs: number | null;
}

/** 먼저 공시한 머클 루트(batch_done의 root:{구간}·rootAt:{구간}, ADR-0232 결정 5) */
export interface EarlyRoot {
  root: string;
  atMs: number;
}

/** 이어 붙여 읽은 참가자 */
export interface MemberBytes {
  packed: Uint8Array;
  size: number;
}

export const BATCH_STORE = Symbol('admission.BatchStore');
export interface BatchStore {
  /** 회차 일정 사본(q:{event:E}:cfg). 없으면 null */
  scheduleOf(eventId: string): Promise<BatchSchedule | null>;
  closed(eventId: string, group: ShuffleGroup): Promise<ClosedBatch | null>;
  /** 묶음 참가자(사전 검증 토큰 해시, 겹침 없이). 큰 묶음도 회차 샤드를 오래 막지 않게 나눠 읽는다 */
  members(eventId: string, group: ShuffleGroup): Promise<string[]>;
  /** 묶음 참가자를 32바이트씩 이어 붙인 값(차례 없음, 겹칠 수 있음)과 다 읽은 때의 집합 크기. 겹침을 뺀 수가 size와 다르면 덜 읽은 것이니 쓰지 않는다(ADR-0459 결정 2) */
  memberBytes(eventId: string, group: ShuffleGroup): Promise<MemberBytes>;
  /** 게시 표시. 게시 전이면 null */
  published(eventId: string, group: ShuffleGroup): Promise<PublishedBatch | null>;
  /** 사람별 결과 q:batch:{토큰 해시} = {번호}:{세대}(수명 판매 종료). 같은 값을 다시 써도 되므로 잠시 안 되면 그 덩어리를 다시 보낸다 */
  writeResults(group: ShuffleGroup, entries: Iterable<BatchEntry>, gen: number, expireAtMs: number): Promise<void>;
  /** 아무도 갖지 않는 번호(잃은 SADD의 자리)를 빠진 번호 비트맵에 켠다 */
  markRemoved(eventId: string, seqs: readonly number[], expireAtMs: number): Promise<void>;
  /** 게시 시각과 머클 루트를 비어 있을 때만 쓴다(두 번째 게시가 게시 시각을 늦춰 분산 창을 다시 닫지 않게) */
  markPublished(eventId: string, group: ShuffleGroup, atMs: number, root: string): Promise<void>;
  /** 머클 루트를 비콘 전에 공시한다. 비어 있을 때만 쓰고, 공시 시각은 저장소 시각(Redis TIME)이다. 남아 있는 값(먼저 쓴 값)을 돌려준다(ADR-0232 결정 5) */
  markRoot(eventId: string, group: ShuffleGroup, root: string, expireAtMs: number): Promise<EarlyRoot>;
  /** 먼저 공시한 머클 루트. 없으면 null */
  earlyRootOf(eventId: string, group: ShuffleGroup): Promise<EarlyRoot | null>;
  /**
   * 게시 전 복제 확인(ADR-0181 결정 5, ADR-0182 결정 7): 묶음 표시가 읽은 값(marker)과 같은 노드에서만 한 번 쓰고(wait:{n}) WAIT로 최소 복제본 수가 받았는지 본다.
   * 복제는 순서대로라 그 쓰기가 복제됐으면 묶음 표시까지 복제됐다. 표시가 다르거나(장애 전환 중 다른 노드) 모자라면 false(그 주기는 게시하지 않는다)
   */
  confirmReplicated(eventId: string, group: ShuffleGroup, marker: string): Promise<boolean>;
  /** 다시 쓰기 표시를 본 값일 때만 지운다 */
  clearRepair(eventId: string, group: ShuffleGroup, repairAtMs: number): Promise<void>;
  /** q:{event:E}:verify에서 값이 VERIFYING·BLOCKED(§7)이거나 ORPHAN(목록 고정 뒤 되돌리기·취소가 남긴 주인 없는 자리)인 해시들. 게시 때 그 번호를 빠진 번호로 돌린다. 돌릴 것이 없다는 것을 한 번에 알면 해시를 읽지 않는다(ADR-0233) */
  toRemoveAmong(eventId: string, group: ShuffleGroup, hashes: Iterable<string>): Promise<string[]>;
}

/** 일정에서 게시가 쓰는 값 */
export interface BatchSchedule {
  startsAtMs: number;
  opensAtMs: number;
  batchWindowMs?: number;
}

/** 묶음 구간 길이의 처음 값(리더와 같다) */
const BATCH_WINDOW_DEFAULT_MS = 2_000;
/** 목록을 고정하는 시각: 로비는 오픈, 묶음은 구간 끝(ADR-0231 결정 7) */
export const fixAtOf = (schedule: BatchSchedule, group: ShuffleGroup): number => (group === 'lobby' ? schedule.opensAtMs : schedule.opensAtMs + (schedule.batchWindowMs ?? BATCH_WINDOW_DEFAULT_MS));

/** 토큰 해시 하나의 바이트 수 */
export const HASH_BYTES = 32;
export const ROOT_CALCULATOR = Symbol('admission.RootCalculator');
/** 작업 스레드로 세지 못한 까닭: 스레드가 죽음, 한도를 넘김, 답의 모양이 틀림 */
export type RootFallback = 'exit' | 'timeout' | 'reply';
export interface RootCount {
  root: Buffer;
  /** 나눠 센 작업 스레드 수. 0이면 주 스레드가 셌다 */
  threads: number;
  fallback?: RootFallback;
  /** 물러난 까닭의 글(처음 난 오류). 로그에서 사람이 읽는다 */
  fallbackReason?: string;
}
/** 정렬한 목록(32바이트씩 이어 붙임)의 머클 루트. 어떤 길로 세도 값은 같다(ADR-0459 결정 3) */
export interface RootCalculator {
  root(sorted: Uint8Array): Promise<RootCount>;
}
/** 주 스레드에서 한 번에 센다 */
export const inlineRoots: RootCalculator = {
  root: async (sorted) => ({ root: merkleRoot(Array.from({ length: sorted.byteLength / HASH_BYTES }, (_, i) => sorted.subarray(i * HASH_BYTES, (i + 1) * HASH_BYTES))), threads: 0 }),
};

export const ORDER_MAKER = Symbol('admission.OrderMaker');
/** 셔플 앞뒤의 차례 계산. 어떤 길로 해도 값은 같다(ADR-0624·0626) */
export interface OrderMaker {
  /** 32바이트씩 이어 붙인 참가자 해시를 오름차순으로 세우고 겹침을 뺀다(셔플 전 배열) */
  sort(packed: Uint8Array): Promise<Uint8Array>;
  /** 결합 키로 섞은 순번(순위 → 정렬한 목록의 자리) */
  order(count: number, key: Uint8Array): Promise<Uint32Array>;
}
/** 주 스레드에서 한다 */
export const inlineOrder: OrderMaker = { sort: async (packed) => sortPacked(packed), order: async (count, key) => shuffleOrder(count, key) };

export const ROOT_SIGNALS = Symbol('admission.RootSignals');
/** 루트를 공시한 때의 시간 기록(ADR-0459 결정 5). sinceFixMs·leadMs는 저장소 시각, 단계별 시간은 단조 시계로 잰다 */
export interface RootDisclosure {
  eventId: string;
  group: ShuffleGroup;
  members: number;
  /** 목록 고정부터 공시까지 */
  sinceFixMs: number;
  /** 공시부터 라운드까지 남은 시간. 음수면 늦었다(late_root) */
  leadMs: number;
  readMs: number;
  sortMs: number;
  rootMs: number;
  threads: number;
  fallback?: RootFallback;
  fallbackReason?: string;
}
export interface RootSignals {
  disclosed(d: RootDisclosure): void;
}

/** 공시 기록(q:{event:E}:shuffle, ADR-0231 결정 6). 멈춤 표시는 이유와 시각을 함께 둔다(RB-35 CLI만 지운다) */
export type BeaconStopReason = 'beacon' | 'stale_round' | 'late_commit' | 'no_commit' | 'late_root' | 'members_changed' | 'unauthorized' | 'seed_unavailable' | 'unknown';
/** RB-35 비상 표시(emergency:{구간}). signed는 적용한 서명 묶음 원문이고, 게시 직전에 다시 검증한다(ADR-0239 결정 15) */
export interface EmergencyMark {
  atMs: number;
  stopReason: BeaconStopReason;
  reason: string;
  signed: unknown;
}
/** RB-35 다시 공시 이력 한 줄(recommit:{구간}) */
export interface RecommitMark {
  atMs: number;
  prev: number;
  round: number;
  reason: string;
  signed: unknown;
}
export interface ShuffleRecord {
  commit: string;
  round: number;
  sealed: string;
  atMs: number;
  stopped?: { reason: BeaconStopReason; atMs: number };
  /** 게시 때 받은 비콘(16진, ADR-0232 결정 6) */
  beacon?: string;
  signature?: string;
  /** 공개한 시드(16진)와 공개 시각(ADR-0232 결정 7) */
  seed?: string;
  seedAtMs?: number;
  /** RB-35 더 기다리기의 끝(밀리초, ADR-0239 결정 10) */
  waitUntilMs?: number;
  /** RB-35 시드만 쓰는 비상 셔플을 허가함(ADR-0239 결정 11) */
  emergency?: EmergencyMark;
  /** RB-35 커밋 다시 공시 이력(ADR-0239 결정 12) */
  recommits?: RecommitMark[];
  /** emergency:·recommit: 칸이 있는데 모양이 틀렸다(위조·손상). 없는 것으로 치지 않고 멈춘다 */
  runbookInvalid?: boolean;
}

export const RUNBOOK_AUTH = Symbol('admission.RunbookAuth');
/** 공시 기록의 RB-35 표시를 서명으로 다시 확인한다(ADR-0239 결정 15). 운영은 SignedMarkAuth */
export interface RunbookAuth {
  authorized(eventId: string, group: ShuffleGroup, rec: ShuffleRecord): boolean;
}
/** 공개키 목록이 없는 환경: 표시가 있으면 믿지 않는다 */
export const denyRunbookAuth: RunbookAuth = { authorized: () => false };
export const SHUFFLE_RECORDS = Symbol('admission.ShuffleRecords');
export interface ShuffleRecords {
  read(eventId: string, group: ShuffleGroup): Promise<ShuffleRecord | null>;
  /** 멈춤을 비어 있을 때만 쓴다(공시 기록이 없어도 쓴다). 수명은 회차 키와 같게 늦은 쪽으로만 늘린다. 이 호출이 쓴 때만 true다(SEV1을 한 번만 내려고) */
  stop(eventId: string, group: ShuffleGroup, atMs: number, reason: BeaconStopReason, expireAtMs: number): Promise<boolean>;
  /** 게시 때 받은 비콘 값과 서명을 비어 있을 때만 쓴다(ADR-0232 결정 6). 사람별 결과를 쓰기 전에 부른다. 공시 라운드가 expectRound와 다르거나 비상 표시가 있으면 쓰지 않고 false다(ADR-0239 M1) */
  recordBeacon(eventId: string, group: ShuffleGroup, value: string, signature: string, expireAtMs: number, expectRound: number): Promise<boolean>;
  /** 공개한 시드를 비어 있을 때만 쓴다(ADR-0232 결정 7) */
  reveal(eventId: string, group: ShuffleGroup, seed: string, atMs: number, expireAtMs: number): Promise<void>;
}

export const SEED_SOURCE = Symbol('admission.SeedSource');
/** 묶음마다 따로 둔 시드(커밋은 오픈 10분 전 공시). 운영은 KMS 봉인(BUILD_ORDER HOT-041) */
export interface SeedSource {
  seed(eventId: string, group: ShuffleGroup): Promise<Buffer>;
}

export const BEACON = Symbol('admission.Beacon');
/** 비콘 라운드의 값과 서명(16진). 공시 기록과 검증 화면에 그대로 낸다 */
export interface BeaconRound {
  value: Buffer;
  signature: string;
}
/** 미리 공시한 비콘 라운드. 아직 나오지 않았으면 null(그 라운드를 기다린다, ADR-0050 결정 7). 운영은 drand(HOT-041) */
export interface Beacon {
  round(eventId: string, group: ShuffleGroup): Promise<BeaconRound | null>;
  /** 공시 기록에 저장한 비콘(16진)을 믿어도 되는가: 그 라운드의 서명이 맞고 값이 서명과 맞을 때만 true다(ADR-0239 결정 12). 중계를 부르지 않는다 */
  verifyStored(eventId: string, group: ShuffleGroup, round: number, value: string, signature: string): boolean;
}

export const RESULT_FILES = Symbol('admission.ResultFiles');
/** 결과 파일을 고르는 토큰 해시 앞자리 수(queue-svc의 202 resultPath와 같다). 파일 수 = 16진 앞 세 자리(4,096개 [가정], ADR-0232 결정 2) */
export const RESULT_PREFIX_LEN = 3;
/** 결과 파일 {shuffle-results|batch-results}/{토큰 해시 앞 세 자리}.json({해시: 번호}). 운영은 객체 저장소(ObjectStoreResultFiles, ADR-0232 결정 1) */
export interface ResultFiles {
  /** 파일은 쓸 차례에 하나씩 꺼낸다. 한꺼번에 펼치면 100만 명에서 이벤트 루프가 1초 넘게 멈춘다(ADR-0624) */
  write(eventId: string, group: ShuffleGroup, files: Iterable<readonly [string, Record<string, number>]>): Promise<void>;
}

/** 객체 저장소 쓰기(실제 S3 어댑터는 BUILD_ORDER HOT-012). 실패하면 던진다. 구현은 호출마다 짧은 마감(5초 [가정])을 둬야 한다. 마감이 없어 PUT이 멈추면 그 구간의 게시가 영영 끝나지 않는다 */
export interface ResultObjectStore {
  put(i: { key: string; body: string; contentType: string; cacheControl: string }): Promise<void>;
}
