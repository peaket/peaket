// 리더 컨텍스트의 포트: 대기열 Redis의 리더 쓰기(펜싱 Lua)와 Lease 세대(docs/features/queue-admission.md §5, ADR-0056·0182).
import type { Decrease } from './aimd.js';
import type { LeaderControlWrite } from './control.js';

/** 회차 일정 사본(q:{event:E}:cfg)에서 리더가 쓰는 값 */
export interface EventPlan {
  opensAtMs: number;
  startsAtMs: number;
  lobbyShuffle: boolean;
  openBatch: boolean;
  /** 오픈 직후 묶음 구간 길이(없으면 2초 [가정]) */
  batchWindowMs?: number;
  /** 결제사 묶음 이름과 승인 상한(초당 건수). 둘 다 있을 때만 쓴다(ADR-0226 결정 9) */
  pgKey?: string;
  pgTps?: number;
  /** 묶음 구간의 공시 라운드(q:{event:E}:shuffle의 round:1). 있으면 결과 공개 예정 시각을 정하고, 없으면 구간 끝 + 11초 [가정](ADR-0231 결정 8) */
  batchRound?: number;
  /** 추가 오픈 앞에 새 입장을 멈추는 구간 [holdFromMs, opensAtMs)(ADR-0707). 지난 구간은 뜻이 없다 */
  extraOpen?: { holdFromMs: number; opensAtMs: number };
  /** 로비 구간의 공시 라운드(round:lobby). 있으면 로비 결과 공개 예정 시각을 정한다(없으면 늦었다고 보지 않는다, ADR-0232 결정 11) */
  lobbyRound?: number;
}

/** 리더 상태 q:{event:E}:ctl에서 읽는 값: 운영자 목표(고정 중일 때만 `target`), 일시정지 묶음, 운영자 칸과 자동 제어 기억(ADR-0226) */
export interface Control {
  target?: number;
  paused: boolean;
  /** 입장 일시정지가 끝날 시각을 지난 시간. 지나지 않았거나 멈추지 않았으면 없다(ADR-0721) */
  pauseOverdueMs?: number;
  /** 운영자 칸(값·고정 만료·복귀 확인). 없으면 없는 것으로 본다 */
  operator?: import('./aimd.js').OperatorState;
  /** 명령 6(대체 결제사 전환)이 쓴 결제사(둘 다 있을 때만 쓴다) */
  pgKey?: string;
  pgTps?: number;
  /** 자동 제어 칸의 원문(aimd.ts memoryFromFields가 읽는다) */
  memory?: Record<string, string | null>;
}

export interface TickInput {
  eventId: string;
  /** 리더 세대 */
  gen: number;
  /** 동시 입장 목표 */
  target: number;
  /** 입장 비율 하한(0.2). 비율은 Lua가 전진 기록으로 센다(PRF-100) */
  ratioFloor: number;
  /** 판매 상태 칸이 없을 때 쓸 값: 리더가 그 회차에서 마지막으로 본 상태(처음은 ON_SALE, ADR-0122) */
  saleStateFallback: string;
  /** 오는 중 창 W(ms) */
  windowMs: number;
  /** 이번 주기의 최대 전진 번호 수(초당 상한 × 0.2초, 일시정지면 0) */
  maxAdvance: number;
  /** 회차 키 수명(판매 종료 + 1일) */
  keepUntilMs: number;
  /** 판매 종료(전진 기록 calls의 수명, docs/data.md) */
  saleEndMs: number;
  lobbyShuffle: boolean;
  openBatch: boolean;
  /** 묶음 구간 끝(묶음을 끈 회차는 쓰지 않는다) */
  closeAtMs: number;
  /** ctl에 함께 쓸 자동 제어 칸(바뀐 칸만, 세대 확인 안에서 쓴다, ADR-0226 결정 2) */
  fields?: Record<string, string>;
  /** 묶음 결과 공개 예정 = 구간 끝 + 이 값(ms). 공시 라운드에서 정한다(없으면 11초 [가정], ADR-0231 결정 8) */
  batchResultDelayMs?: number;
  /** 로비 결과 공개 예정 시각(ms, 공시 라운드 예정 + 5초 [가정]). 없으면 로비 게시를 늦었다고 보지 않는다(ADR-0232 결정 11) */
  lobbyResultAtMs?: number;
}

export type TickResult =
  | { kind: 'FENCED' }
  | {
      kind: 'OK';
      serving: number;
      /** 이번에 지난 유효 번호 수 */
      advanced: number;
      slots: number;
      soon: number;
      inFlight: number;
      /** 발급된 번호 − serving(줄 선 사람의 어림, 수요 판단에 쓴다) */
      waiting: number;
      /** 낡아서 뺀 곧 입장 항목 수 */
      dropped: number;
      lobbyMarked: 0 | 1;
      batchMarked: 0 | 1;
      batchPublished: 0 | 1;
      repair: 0 | 1;
      /** 로비 결과를 게시했는가(pub:lobby)와 다시 쓰기 표시(repair:lobby) */
      lobbyPublished?: 0 | 1;
      lobbyRepair?: 0 | 1;
      /** 첫 전진 문이 닫혀 이번 주기에 부를 번호가 없다(발급한 번호는 있는데 serving이 문까지 왔다, ADR-0231 결정 14) */
      gated?: 0 | 1;
      /** 이번 주기의 입장 비율(0~1, 표본이 없으면 1) */
      ratio: number;
      /** 이번 주기에 쓴 판매 상태 */
      saleState: string;
    };

export interface CloseInput {
  eventId: string;
  gen: number;
  keepUntilMs: number;
  opensAtMs: number;
  closeAtMs: number;
  lobbyShuffle: boolean;
  openBatch: boolean;
}
export type CloseResult = 'OK' | 'NONE' | 'FENCED' | 'RB05' | 'EARLY';

/** queue-svc의 RB-05와 같은 입력(ADR-0181) */
export interface Rb05Input {
  eventId: string;
  expireAtMs: number;
  skippedExpireAtMs: number;
  skipBase: number;
  opensAtMs: number;
  closeAtMs?: number;
  lobbyShuffle: boolean;
  openBatch: boolean;
}
/** queue-svc와 같다: SKIPPED(이번에 건너뜀, 확인 전), PENDING(이미 건너뛰었고 복제 확인 전), DONE(ADR-0186) */
export type Rb05Result = { kind: 'SKIPPED'; start: number; end: number; gen: number } | { kind: 'PENDING' } | { kind: 'DONE' };
/** RB-05 복제 확인(queue-svc와 같다) */
export type Rb05Confirm = 'CONFIRMED' | 'WAITING' | 'NONE';

export const LEADER_STORE = Symbol('admission.LeaderStore');
export interface LeaderStore {
  /** 진행 중인 회차 목록 q:{admission}:events(점수 = 판매 종료 + 1일). 점수가 지난 회차는 지운다 */
  activeEvents(nowMs: number): Promise<string[]>;
  /** 리더만 부르는 만료 회차 정리. 그림자는 읽지 않는다(읽기 전용 ACL) */
  pruneEvents?(nowMs: number): Promise<void>;
  schedule(eventId: string): Promise<EventPlan | null>;
  control(eventId: string, nowMs: number): Promise<Control>;
  /**
   * q:{admission}:ctl의 명령 11(자동화 정지)과 전체 범위 명령 3(allPaused, ADR-0365 결정 6. 칸이 없으면 거짓),
   * 전체 범위 명령 6 대체 결제사 전환의 결제사 묶음(pgKey·pgTps, 둘 다 맞을 때만, ADR-0366 결정 4)
   */
  platformControl(): Promise<{ autoStopped: boolean; allPaused?: boolean; pgKey?: string; pgTps?: number }>;
  /**
   * 제어 gRPC 쓰기(F-02-1, ADR-0365 결정 5): 리더 키(q:{event:E}:leader, 전체는 q:{admission}:leader)와 세대를 견주는 Lua 하나다.
   * 세대가 낮으면 FENCED이고 아무것도 쓰지 않는다. 판이 그 종류의 판 칸보다 클 때만 칸을 쓰고, 쓴 뒤(또는 지금)의 판을 돌려준다.
   * 없는 저장소(시험 대역)는 제어를 받지 않는다
   */
  applyControl?(w: LeaderControlStoreWrite): Promise<LeaderControlResult>;
  /**
   * 회차와 무관한 리더 세대 키(q:{admission}:leader)의 세대 확인(RV-02, ADR-0365 결정 5): 내 세대가 낮으면 FENCED, 높으면 내 세대로 올린다(수명 없음).
   * 새 리더가 서면 루프가 한 번 부른다
   */
  bumpPlatform?(gen: number): Promise<'OK' | 'FENCED'>;
  /**
   * 그 세대 키와 견주기만 한다(올리지 않는다, RV-02). 회차 범위 제어 쓰기가 쓰기 전에 부른다: 새 리더가 키를 올렸으면 아직 아무도 올리지 않은
   * 회차 키(오픈 전)에도 옛 세대는 쓰지 못한다. 전체 범위 쓰기는 제어 쓰기 Lua가 같은 키로 펜싱한다
   */
  checkPlatform?(gen: number): Promise<'OK' | 'FENCED'>;
  /** 명세 acquire의 BUMP */
  bump(eventId: string, gen: number, keepUntilMs: number): Promise<'OK' | 'FENCED'>;
  /** 명세 plan·applyWrite의 ADVANCE(정리·빈자리·전진·기록을 Lua 하나로) */
  tick(i: TickInput): Promise<TickResult>;
  /** 명세 plan·applyWrite의 CLOSE(로비·묶음 표시) */
  close(i: CloseInput): Promise<CloseResult>;
  /** 진입 Degraded의 도착 시각 칸 닫기: 칸 끝 + 20초 [가정]이 지난 칸을 닫고 쓰지 않은 번호를 빠진 번호로 돌린다(ADR-0223 결정 7) */
  closeArrivalSlots(i: ArrivalCloseInput): Promise<ArrivalCloseResult>;
  rb05(i: Rb05Input): Promise<Rb05Result>;
  /** RB-05 복제 확인(ADR-0186): 표시 → 붙은 온라인 복제본 수만큼 WAIT → 지우기. queue-svc 진입 저장소와 같은 순서다 */
  confirmRb05(i: { eventId: string }): Promise<Rb05Confirm>;
}

export interface ArrivalCloseInput {
  eventId: string;
  gen: number;
  /** 회차 키의 수명(빠진 번호 비트맵·리더 키) */
  keepUntilMs: number;
}
/** slots: 이번에 닫은 칸 수, returned: 빠진 번호로 돌린 번호 수. RB05: 장애 전환 뒤 RB-05 전이거나 복제 확인 전이라 쓰지 않았다(다음 주기에 다시) */
export interface ArrivalCloseResult {
  kind: 'OK' | 'NONE' | 'FENCED' | 'RB05';
  slots: number;
  returned: number;
}

/** 자동 제어의 판단 입력(ADR-0226 결정 4). 한 번 읽은 결과에서 회차별 입력을 꺼낸다 */
export const CONTROL_INPUTS = Symbol('admission.ControlInputsReader');
export interface ControlInputsReader {
  read(): Promise<ControlSnapshot>;
}
export interface ControlSnapshot {
  forEvent(eventId: string): import('./aimd.js').EventInputs;
  /**
   * 결제사별 낮춘 채널 상한 비율(%, `min by (pg) (payment_pg_limit_ratio)`, ADR-0366 결정 10). 'failed'는 조회 실패(리더가 마지막 값을 쓴다).
   * 없으면 비율을 읽지 않는 입력 리더다(100으로 본다)
   */
  readonly pgLimitRatios?: ReadonlyMap<string, number> | 'failed';
}

/** Lease 리더(플랫폼 LeaseElector). 리더가 아니면 세대가 없다 */
export const ELECTOR = Symbol('admission.Elector');
export interface Elector {
  /** 지금 이 파드가 받은 리더 세대. 리더가 아니거나 Lease를 잃는 중이면 undefined다 */
  generation(): number | undefined;
}

/** 게시(PublishBatchResults.run). 리더가 구간(묶음·로비)마다 부른다 */
export interface Publisher {
  run(i: { eventId: string; group?: 'lobby' | number }): Promise<{ status: string; reason?: string; first?: boolean }>;
  /** 리더를 잃으면 들고 있던 큰 목록을 비운다 */
  forget?(): void;
}
export const PUBLISHER = Symbol('admission.Publisher');

/** 시드 공개(RevealShuffleSeeds.run, 오픈 60분 뒤, ADR-0232 결정 7) */
export interface SeedRevealer {
  run(i: { eventId: string; group: 'lobby' | number; opensAtMs: number; expireAtMs: number }): Promise<{ status: string }>;
}
export const SEED_REVEALER = Symbol('admission.SeedRevealer');

/** 저장소 제어 쓰기 한 번(세대·판·명령과 칸) */
export interface LeaderControlStoreWrite extends LeaderControlWrite {
  readonly gen: number;
  readonly version: number;
  readonly commandId: string;
  /** 회차 키 수명(판매 종료 + 1일). 모르면 없다(수명을 늘리지 않는다) */
  readonly keepUntilMs?: number;
}
export type LeaderControlResult = { readonly kind: 'FENCED' } | { readonly kind: 'OK'; readonly appliedVersion: number; readonly changed: boolean };

/** 적용한 자동 감축을 운영 명령 기록으로 보내는 길(ADR-0572). 기다리지 않고 던지지 않는다 */
export const AUTO_ACTION_SINK = Symbol('admission.AutoActionSink');
export interface AutoActionSink {
  offer(a: { eventId: string; generation: number; atMs: number; decrease: Decrease }): void;
}

export const LEADER_CYCLE_SNAPSHOTS = Symbol('admission.LeaderCycleSnapshots');
