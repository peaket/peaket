// 좌석맵 Worker 진입점(docs/frontend.md §5.2·§4.7, BUILD_ORDER HOT-110). 받은 메시지를 Zod로 검사하고 엔진(engine.ts)에 넘긴다.
// 입력은 protocol.ts의 ToWorker(init·stream·viewport·pointer…), 출력은 FromWorker(ready·view·hit·connection…)다.
// 메인 스레드 대체(client.ts)도 같은 처리기를 쓴다. 캔버스 화소 크기(화면 크기 × dpr)는 두 길 모두 이 처리기가 맞춘다.
// 실시간(BAT-182, HOT-357): 첫 그림 뒤 stream을 받으면 좌석 델타 WebSocket(connection.ts)과 세대·갭 다시 맞추기(delta-sync.ts)를 연다.
// 화면에 보이는 구역만 1초 머문 뒤 구독하고(16개 상한), 델타는 엔진에 반영하며, 전체 보기·16개 초과 구역은 5초 스냅샷으로 갱신한다.
// 잃은 변경분은 좌석 단계의 30초 전체 스냅샷과, 좌석 경합 409 뒤의 구역 스냅샷(resyncSeats)이 메운다(ADR-0514).
import { deltaE2eMs } from './clock';
import { createSeatConnection, type SeatSocket, type StateDetail } from './connection';
import { createDeltaSync } from './delta-sync';
import { SeatMapEngine, type BitmapFactory } from './engine';
import { type DecodedLayout, FLAG, isRestrictedView, sectionOf, type SeatMapColumnsFile } from './layout';
import { sectionStatus } from './overview';
import { seatState, type Ctx2D } from './paint';
import { FromWorker, LIST_STATES, ToWorker } from './protocol';
import { decodeSnapshot, MAX_SUBSCRIBED_SECTIONS, type Snapshot } from './wire';

export interface Host {
  post(m: FromWorker, transfer?: Transferable[]): void;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** 다음 화면 갱신(그린 것이 화면에 나간 뒤). Worker 안 requestAnimationFrame이 없으면 setTimeout */
  nextFrame(): Promise<void>;
  now(): number;
  /** 좌석 델타 WebSocket을 연다(Worker는 전역 WebSocket, 시험은 가짜 소켓을 넣는다) */
  openSocket?(url: string, protocols: string[]): SeatSocket;
  /** 타이머(가짜 시계로 도는 시험이 바꾼다) */
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  /** 서버 시계(보정 표본이 없을 때). 시험은 가짜 시각을 넣는다 */
  serverNow?(): number;
  random?(): number;
}

type Canvas = { width: number; height: number };

/** 파일·스냅샷 요청의 HTTP 오류(화면이 상태로 다음 동작을 고른다) */
class FetchFailed extends Error {
  readonly source: 'layout' | 'snapshot';
  readonly status: number;
  readonly problem: string | undefined;
  readonly retryAfter: number | undefined;
  constructor(source: 'layout' | 'snapshot', status: number, problem?: string, retryAfter?: number) {
    super(`${source === 'layout' ? '좌석맵 파일' : '좌석 스냅샷'} ${status}`);
    this.source = source;
    this.status = status;
    this.problem = problem;
    this.retryAfter = retryAfter;
  }
}

/** 응답 → FetchFailed(문제 유형은 type 주소의 끝, Retry-After는 초만 읽는다) */
async function failed(source: 'layout' | 'snapshot', res: Response): Promise<FetchFailed> {
  let problem: string | undefined;
  if ((res.headers.get('content-type') ?? '').includes('json')) {
    try {
      const t = ((await res.json()) as { type?: unknown }).type;
      if (typeof t === 'string') problem = t.split('/').filter(Boolean).pop();
    } catch {
      /* 본문을 읽지 못해도 상태로 가른다 */
    }
  }
  const ra = Number(res.headers.get('retry-after'));
  return new FetchFailed(source, res.status, problem, res.headers.has('retry-after') && Number.isFinite(ra) && ra >= 0 ? ra : undefined);
}

/** 누름에 확대로 답한 뒤 이 시간 안의 누름(더블클릭의 두 번째)은 고르지 않는다 [가정](ADR-0236) */
const AFTER_ZOOM_GUARD_MS = 300;

/** 읽기 요청 시간 제한(docs/frontend.md §4.1 '시간 초과' 읽기 10초) */
const READ_TIMEOUT_MS = 10_000;
const timeoutSignal = (): AbortSignal => AbortSignal.timeout(READ_TIMEOUT_MS);

/** 구역이 화면에 이만큼 이어져 보이면 구독한다 [가정](docs/frontend.md §5.2, FE-T11) */
const SUBSCRIBE_DWELL_MS = 1_000;
/** 구독 집합을 바꾸는 최소 간격. 서버 상한(초당 2번)보다 보수적이다 [가정](§4.4.1) */
const SUBSCRIBE_MIN_INTERVAL_MS = 1_000;
/** 전체 보기·16개 초과 구역의 스냅샷 갱신 간격 [가정](§5.2) */
const SNAPSHOT_REFRESH_MS = 5_000;
/** 좌석 단계이고 연결이 live일 때 전체 스냅샷을 청하는 간격의 상한 [가정](§5.2, ADR-0514) */
const FULL_SNAPSHOT_MAX_AGE_MS = 30_000;

/** 좌석맵 파일 주소의 판 번호만 바꾼 주소(…/{layoutVersion}.json). 그 꼴이 아니면 undefined */
function layoutUrlAt(url: string, version: number): string | undefined {
  const m = /\/\d+\.json(?=$|[?#])/.exec(url);
  return m ? `${url.slice(0, m.index)}/${version}.json${url.slice(m.index + m[0].length)}` : undefined;
}

/** 파는 좌석 가운데 시야 제한 좌석 수 */
function restrictedViewSeatsOf(L: DecodedLayout): number {
  let count = 0;
  for (let k = 0; k < L.N; k++) if (isRestrictedView(L, k) && !((L.attr[k]! >> 4) & FLAG.EXCLUDED)) count++;
  return count;
}

/** 좌석 하나의 목록 상태 코드(지도와 같은 판정, 휠체어·방금 놓은 좌석은 목록에서 가능으로 본다) */
function listStateOf(e: SeatMapEngine, k: number): number {
  const s = seatState(e.state[k]!, e.L.attr[k]!, e.isMine(k), e.isRecentlyReleased(k, Date.now()));
  return LIST_STATES.indexOf(s === 'wheelchair' || s === 'recently-released' ? 'available' : s);
}

/** 메시지 하나를 처리하는 함수를 만든다(Worker와 메인 스레드 대체가 함께 쓴다) */
export function createHandler(host: Host, getCtx: (canvas: OffscreenCanvas | HTMLCanvasElement) => Ctx2D, bitmaps?: BitmapFactory) {
  let engine: SeatMapEngine | null = null;
  let canvas: Canvas | null = null;
  /** 지금 화면 크기(CSS px). 부드러운 확대의 기본 기준점(가운데)에 쓴다 */
  let viewW = 0;
  let viewH = 0;
  let lastView = '';
  /** 접근성 목록이 연 구역 */
  let listed: number | null = null;
  /** 로딩 중에 바뀐 화면 크기(엔진을 만들 때 쓴다) */
  let pendingViewport: { w: number; h: number; dpr: number } | null = null;
  /** 엔진이 생기기 전에 온 등급 차례·이름 */
  let pendingTiers: { tierRank?: string[]; tierNames?: Record<string, string> } | null = null;
  /** 기다리는 그리기(끌기·확대 메시지가 몰려도 프레임마다 한 번만 그린다, docs/frontend.md §3.5 '그리기') */
  let frame: Promise<void> | null = null;
  /** 부드러운 휠 확대: 남은 로그 배율과 기준 화면 점. 여러 휠 사건을 합쳐 한 애니메이션으로 줄인다 */
  let smoothZoom: { logRemaining: number; x: number; y: number } | null = null;
  let smoothRunning = false;
  /** 마우스가 있는 화면 점(떠나면 null). 카메라가 바뀌어도 같은 점으로 다시 판정한다(ADR-0236) */
  let hoverPoint: { x: number; y: number } | null = null;
  /** 화면에 알린 마지막 hover 상태('selectable:overSeat') */
  let hoverPosted = '';
  /** 누름에 확대로 답한 시각 */
  let zoomedAt = Number.NEGATIVE_INFINITY;
  /** 입장 토큰(init이 준 값). stream의 소켓 인증과 스냅샷 요청에 쓴다 */
  let admission: { token: string; ephemeralKey?: string } | null = null;
  /** 스냅샷 주소(init). 구역 스냅샷은 여기에 ?section=을 붙인다 */
  let snapshotUrl: string | null = null;
  /** 좌석 델타 연결과 세대·갭 다시 맞추기 */
  let connection: ReturnType<typeof createSeatConnection> | null = null;
  let sync: ReturnType<typeof createDeltaSync> | null = null;
  /** 실시간 델타 연결이 live인가. 아니면 5초 전체 스냅샷으로 좌석 상태를 보정한다 */
  let connectionLive = false;
  /** 지금 좌석으로 보이는 구역(가운데 가까운 차례)과 실제로 보낸 구독 집합 */
  let visible: number[] = [];
  let subscribed: number[] = [];
  /** 구역이 처음 보인 시각(1,000ms 머묾을 센다) */
  const seenAt = new Map<number, number>();
  let sentSectionsKey = '';
  let lastSubscribeAt = Number.NEGATIVE_INFINITY;
  let subscribeTimer: unknown;
  /** 전체 보기 5초 스냅샷·16개 초과 구역 순환 스냅샷 */
  let refreshTimer: unknown;
  let refreshMode: 'overview' | 'seats' | null = null;
  let roundRobin = 0;
  /** 전체 스냅샷 요청이 진행 중인가(느린 응답이 겹치지 않게) */
  let refreshing = false;
  /** 받아서 쓴 마지막 전체 스냅샷을 청한 시각(첫 그림의 것도 센다). 실패했거나 숨긴 사이에 버린 요청은 세지 않는다 */
  let lastFullAt = Number.NEGATIVE_INFINITY;
  /** 마지막 전체 스냅샷 요청이 실패했는가(장애 중에 확대할 때마다 당겨 청하지 않게) */
  let fullFailed = false;
  /** 전체나 구역 스냅샷이 401·403을 받았는가. 다시 물어도 같으므로 init을 다시 받을 때까지 둘 다 더 청하지 않는다 */
  let refreshDenied = false;
  /** 탭이 숨겨졌는가(숨긴 동안 5초 갱신을 멈춘다) */
  let hidden = false;
  /** 마지막 닫힘 코드(4401을 '토큰 만료'로 가르는 데 쓴다) */
  let closeCode: number | null = null;
  /** 스트림 세대(dispose·init 뒤에 늦게 온 응답을 버린다) */
  let streamGen = 0;
  /** 열린 목록에 마지막으로 알린 상태(구역 안 거리 → 목록 상태 코드). 보낸 배열은 소유권을 넘겨 비므로 따로 둔다 */
  let toldStates: Uint8Array | null = null;
  /** 마우스 올림 좌석을 맞춘다. 좌석이 바뀌었으면 true */
  const syncHover = (): boolean => {
    if (!engine) return false;
    const changed = hoverPoint ? engine.hoverAt(hoverPoint.x, hoverPoint.y) : engine.clearHover();
    const selectable = engine.hovered >= 0;
    const overSeat = hoverPoint !== null && engine.hasSeatAt(hoverPoint.x, hoverPoint.y);
    const key = `${selectable ? 1 : 0}:${overSeat ? 1 : 0}`;
    if (key !== hoverPosted) {
      hoverPosted = key;
      host.post({ type: 'hover', selectable, overSeat });
    }
    return changed;
  };
  const drawSoon = (): Promise<void> =>
    (frame ??= host.nextFrame().then(() => {
      frame = null;
      draw();
    }));
  const cancelSmoothZoom = (): void => {
    smoothZoom = null;
  };
  /** 부드러운 확대·축소를 프레임마다 조금씩 적용한다(지수 감쇠라 빠르게 시작해 목표에 부드럽게 닿는다) */
  async function runSmoothZoom(): Promise<void> {
    if (smoothRunning) return;
    smoothRunning = true;
    try {
      while (engine && smoothZoom) {
        const goal = smoothZoom;
        if (Math.abs(goal.logRemaining) < 0.002) {
          smoothZoom = null;
          break;
        }
        const stepLog = goal.logRemaining * 0.32;
        const before = engine.cam.scale;
        engine.zoomBy(Math.exp(stepLog), goal.x, goal.y);
        goal.logRemaining -= stepLog;
        draw();
        evaluate();
        if (engine.cam.scale === before) {
          smoothZoom = null;
          break;
        }
        if (Math.abs(goal.logRemaining) < 0.002) {
          smoothZoom = null;
          break;
        }
        await host.nextFrame();
      }
    } finally {
      smoothRunning = false;
      if (engine && smoothZoom) void runSmoothZoom();
    }
  }
  /** 단계·배율이 바뀌었으면 view를 알린다 */
  const notifyView = () => {
    if (!engine) return;
    const v = { type: 'view' as const, level: engine.level(), zoom: Math.round(engine.zoom() * 1000) / 1000, maxZoom: Math.round(engine.maxZoom() * 1000) / 1000, selectable: engine.selectable(), camera: { ...engine.cam } };
    const key = JSON.stringify(v);
    if (key !== lastView) {
      lastView = key;
      host.post(v);
    }
  };
  /** 그리고 view를 알린다 */
  const draw = () => {
    if (!engine) return;
    syncHover();
    engine.draw();
    notifyView();
  };
  const fail = (e: unknown) =>
    host.post({
      type: 'error',
      message: String((e as Error)?.message ?? e),
      ...(e instanceof FetchFailed ? { source: e.source, status: e.status, ...(e.problem ? { problem: e.problem } : {}), ...(e.retryAfter !== undefined ? { retryAfter: e.retryAfter } : {}) } : {}),
    });
  const size = (w: number, h: number, dpr: number) => {
    viewW = w;
    viewH = h;
    if (!canvas) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  };

  // ── 실시간(BAT-182, HOT-357): 스트림·구독·델타·5초 스냅샷 ──────────────
  const setTimer = (fn: () => void, ms: number): unknown => (host.setTimer ? host.setTimer(fn, ms) : setTimeout(fn, ms));
  const clearTimer = (handle: unknown): void => {
    if (handle === undefined) return;
    if (host.clearTimer) host.clearTimer(handle);
    else clearTimeout(handle as ReturnType<typeof setTimeout>);
  };
  const random = (): number => (host.random ? host.random() : Math.random());
  const admissionHeaders = (): Record<string, string> => {
    if (!admission) return {};
    return { 'X-Admission-Token': admission.token, ...(admission.ephemeralKey ? { 'X-Client-Ephemeral-Key': admission.ephemeralKey } : {}) };
  };

  /** 스냅샷 주소에 구역을 붙인다(openapi seatmap-snapshot `?section=`) */
  const sectionUrl = (section: number): string => {
    const base = snapshotUrl!;
    return `${base}${base.includes('?') ? '&' : '?'}section=${section}`;
  };

  /** 구역 하나의 스냅샷(GET seatmap-snapshot?section=). HTTP 오류는 status·Retry-After를 실어 delta-sync가 재시도하게 한다 */
  const fetchSectionSnapshot = async (section: number): Promise<ArrayBuffer> => {
    const res = await host.fetch(sectionUrl(section), { credentials: 'include', headers: admissionHeaders(), cache: 'no-store', signal: timeoutSignal() });
    if (!res.ok) {
      const e = await failed('snapshot', res);
      throw Object.assign(e, { retryAfterMs: (e.retryAfter ?? 0) * 1_000 });
    }
    return res.arrayBuffer();
  };

  /** 전체 스냅샷(5초·30초 갱신). 이미 아는 것보다 낡은 구역은 엔진이 쓰지 않는다 */
  const fetchFullSnapshot = async (): Promise<Snapshot> => {
    const res = await host.fetch(snapshotUrl!, { credentials: 'include', headers: admissionHeaders(), cache: 'no-store', signal: timeoutSignal() });
    if (!res.ok) throw await failed('snapshot', res);
    return decodeSnapshot(await res.arrayBuffer());
  };

  const postSections = (): void => {
    const key = `${visible.join(',')}|${subscribed.join(',')}`;
    if (key === sentSectionsKey) return;
    sentSectionsKey = key;
    host.post({ type: 'sections', visible: [...visible], subscribed: [...subscribed] });
  };

  /** 구독 집합을 바꾼다: 전체 집합을 보내고, 새 구역은 스냅샷으로 맞춘 뒤 델타를 얹는다(§4.4.1) */
  const commitSections = (want: number[], now: number): void => {
    const added = want.filter((s) => !subscribed.includes(s));
    subscribed = want.slice(0, MAX_SUBSCRIBED_SECTIONS);
    lastSubscribeAt = now;
    connection?.setSections(subscribed);
    if (sync && added.length > 0) sync.resync(added);
    postSections();
    draw();
  };

  /** 열린 좌석 목록(접근성 목록)에 한 구역의 지금 상태를 그대로 보낸다 */
  function postSectionState(section: number): void {
    const e = engine;
    if (!e || section < 0 || section >= e.L.S) return;
    const start = e.L.sectionStart[section]!;
    const sec = e.L.file.sections[section]!;
    const states = new Uint8Array(e.L.sectionEnd[section]! - start + 1);
    for (let i = 0; i < states.length; i++) states[i] = listStateOf(e, start + i);
    toldStates = states.slice();
    const offsetsOf = (flag: number): number[] => sec.seats.flags.flatMap((f, i) => (f & flag ? [i] : []));
    host.post(
      { type: 'sectionState', section, version: e.versions.version[section]!, baseIndex: start, states, seats: { seatId: sec.seats.seatId, row: sec.seats.row, number: sec.seats.number, tier: sec.seats.tier, wheelchair: offsetsOf(FLAG.WHEELCHAIR), restrictedView: offsetsOf(FLAG.RESTRICTED_VIEW) }, tiers: e.L.file.tiers },
      [states.buffer],
    );
  }

  /** 바뀐 좌석 가운데 열린 좌석 목록의 구역에 있는 것만 지금 상태로 목록에 알린다 */
  const postListChanges = (e: SeatMapEngine, seats: readonly number[]): void => {
    const section = listed;
    if (section === null) return;
    const inList = seats.filter((k) => sectionOf(e.L, k).section === section);
    if (inList.length === 0) return;
    const offsets = Uint32Array.from(inList, (k) => sectionOf(e.L, k).offset);
    const states = Uint8Array.from(inList, (k) => listStateOf(e, k));
    offsets.forEach((offset, i) => {
      if (toldStates) toldStates[offset] = states[i]!;
    });
    host.post({ type: 'stateChanged', section, version: e.versions.version[section]!, offsets, states }, [offsets.buffer, states.buffer]);
  };

  /** 5초 갱신을 멈춘다(숨긴 탭·연결 끝) */
  const stopRefresh = (): void => {
    if (refreshTimer !== undefined) clearTimer(refreshTimer);
    refreshTimer = undefined;
    refreshMode = null;
  };

  /**
   * 스냅샷이 401·403을 받았다: 전체·구역 어느 쪽이 받았든 처음 한 번만 알리고 둘 다 멈춘다. 화면은 토큰을 갱신하고 init을 다시 보낸다.
   * 그 사이의 두 번째 401·403을 알리면 화면이 예매를 끝낸 것으로 본다
   */
  const deny = (err: unknown): void => {
    if (refreshDenied) return;
    refreshDenied = true;
    stopRefresh();
    sync?.stop();
    fail(err);
  };

  /** 전체 스냅샷을 한 번 받아 반영한다. init·dispose 뒤에 늦게 온 앞 세대의 답은 새 세대의 상태와 화면에 닿지 않는다 */
  async function refreshFull(): Promise<void> {
    const gen = streamGen;
    const askedAt = host.now();
    refreshing = true;
    try {
      const snap = await fetchFullSnapshot();
      // 숨긴 사이에 온 답은 버리고 세지 않는다(다시 보이면 바로 다시 청한다)
      if (gen !== streamGen || hidden || !engine) return;
      const applied = engine.applyFullSnapshot(snap);
      lastFullAt = askedAt;
      fullFailed = false;
      if (!applied) return;
      draw();
      // 목록이 열려 있으면 스냅샷으로 바뀐 좌석 상태도 목록에 반영한다
      if (listed !== null) postSectionState(listed);
    } catch (err) {
      if (gen !== streamGen) return;
      fullFailed = true;
      // 401·403은 다시 물어도 같아 멈춘다. 그 밖은 다음 5초에 다시 시도한다
      if (err instanceof FetchFailed && (err.status === 401 || err.status === 403)) deny(err);
    } finally {
      if (gen === streamGen) refreshing = false;
    }
  }

  /**
   * 5초 차례 하나. 전체 보기·실시간 연결이 live가 아닐 때는 전체 스냅샷 한 번으로 모든 보이는 좌석을 맞춘다.
   * 좌석 단계에서 실시간 연결이 살아 있으면, 다음 차례까지 기다리면 마지막 전체 스냅샷부터 30초를 넘길 때만 전체 스냅샷을 받는다
   * (구역의 마지막 변경분을 잃으면 번호 건너뜀이 드러나지 않는다, ADR-0514). 그 밖의 차례에는 16개를 넘는 구역을 하나씩 돌아가며 받는다(§5.2).
   */
  function refreshOnce(): void {
    if (!engine || !connection || !snapshotUrl || hidden || refreshDenied) return stopRefresh();
    // 이 콜백을 부른 타이머는 끝났다. 핸들을 비워야 아래에서 다음 5초를 다시 잡는다
    refreshTimer = undefined;
    const mode = engine.level() === 'seats' ? 'seats' : 'overview';
    refreshMode = mode;
    if (mode === 'overview' || !connectionLive) {
      if (!refreshing) void refreshFull();
    } else if (!refreshing && host.now() + SNAPSHOT_REFRESH_MS > lastFullAt + FULL_SNAPSHOT_MAX_AGE_MS) {
      void refreshFull();
    } else {
      const extra = visible.filter((s) => !subscribed.includes(s));
      if (extra.length > 0) {
        const s = extra[roundRobin % extra.length]!;
        roundRobin = (roundRobin + 1) % extra.length;
        sync?.resync([s]);
      }
    }
    // 요청이 끝나기를 기다리지 않고 다음 차례를 잡는다(요청은 delta-sync가 한 번에 하나로 줄 세운다)
    if (!hidden && refreshTimer === undefined && connection) refreshTimer = setTimer(refreshOnce, SNAPSHOT_REFRESH_MS);
  }

  /**
   * 갱신 주기를 지금 단계에 맞춘다(단계가 바뀔 때만 5초를 다시 센다). 좌석 단계로 들어올 때는 첫 차례를 마지막 전체 스냅샷 + 30초보다
   * 늦게 두지 않는다. 마지막 요청이 실패했거나 가는 중이면 당기지 않는다
   */
  function scheduleRefresh(): void {
    const mode = engine && engine.level() === 'seats' ? 'seats' : 'overview';
    if (hidden || refreshDenied || !connection || !engine) return stopRefresh();
    if (refreshMode === mode && refreshTimer !== undefined) return;
    if (refreshTimer !== undefined) clearTimer(refreshTimer);
    refreshMode = mode;
    const untilDue = mode === 'seats' && !fullFailed && !refreshing ? Math.max(0, lastFullAt + FULL_SNAPSHOT_MAX_AGE_MS - host.now()) : SNAPSHOT_REFRESH_MS;
    refreshTimer = setTimer(refreshOnce, Math.min(SNAPSHOT_REFRESH_MS, untilDue));
  }

  /**
   * 보이는 구역과 구독 집합을 다시 센다. 새로 보인 구역은 1,000ms 이어져야 넣고, 화면 밖으로 나간 구역은 바로 뺀다.
   * 집합이 바뀌면 1,000ms에 한 번만 보내고, 아직 머묾이 차지 않은 구역이 있으면 그때를 예약한다.
   */
  function evaluate(): void {
    const e = engine;
    if (!e || !connection) return;
    const now = host.now();
    visible = e.visibleSections();
    const seen = new Set(visible);
    for (const s of [...seenAt.keys()]) if (!seen.has(s)) seenAt.delete(s);
    for (const s of visible) if (!seenAt.has(s)) seenAt.set(s, now);
    let want: number[] = [];
    if (e.level() === 'seats') {
      for (const s of visible) if (now - (seenAt.get(s) ?? now) >= SUBSCRIBE_DWELL_MS) want.push(s);
      want = want.slice(0, MAX_SUBSCRIBED_SECTIONS);
    }
    const changed = want.join(',') !== subscribed.join(',');
    if (subscribeTimer !== undefined) {
      clearTimer(subscribeTimer);
      subscribeTimer = undefined;
    }
    // 새로 보이는 구역이 1초를 채우기 전에는 바꾸지 않는다. 바꾸기 간격이 이미 지나도 머묾을 기다린다
    const pending = visible.filter((s) => !subscribed.includes(s) && !want.includes(s));
    let dwellWait = 0;
    if (pending.length > 0) {
      let earliest = Number.POSITIVE_INFINITY;
      for (const s of pending) earliest = Math.min(earliest, (seenAt.get(s) ?? now) + SUBSCRIBE_DWELL_MS);
      if (earliest > now) dwellWait = earliest - now;
    }
    if (changed) {
      const wait = Math.max(lastSubscribeAt + SUBSCRIBE_MIN_INTERVAL_MS - now, dwellWait);
      if (wait <= 0) commitSections(want, now);
      else subscribeTimer = setTimer(evaluate, wait);
    } else if (dwellWait > 0) {
      subscribeTimer = setTimer(evaluate, dwellWait);
    }
    postSections();
    scheduleRefresh();
  }

  /**
   * 델타를 반영한 뒤 목록이 연 구역이면 바뀐 좌석만 알린다(§4.4.1). 델타의 번호는 목록의 번호와 다르고 버린 델타도 있어,
   * 델타의 값을 옮기지 않고 엔진의 지금 상태를 마지막으로 알린 상태와 견준다
   */
  const onApplied = (sections: readonly number[]): void => {
    draw();
    const e = engine;
    if (!e || listed === null || !sections.includes(listed)) return;
    // init을 다시 받아 견줄 상태가 없으면 구역 전체를 보낸다
    if (!toldStates) return postSectionState(listed);
    const start = e.L.sectionStart[listed]!;
    const changed: number[] = [];
    toldStates.forEach((told, offset) => {
      if (listStateOf(e, start + offset) !== told) changed.push(start + offset);
    });
    postListChanges(e, changed);
  };

  /** 구역 스냅샷으로 다시 맞춘 뒤 목록이 열린 구역이면 전체 상태를 다시 보낸다(델타에 없던 변화 포함) */
  const onSnapshotApplied = (sections: readonly number[]): void => {
    if (listed !== null && sections.includes(listed)) postSectionState(listed);
  };

  /** 스트림 상태를 모두 정리한다(dispose·init 다시) */
  const stopStream = (): void => {
    streamGen++;
    cancelSmoothZoom();
    stopRefresh();
    refreshing = false;
    if (subscribeTimer !== undefined) clearTimer(subscribeTimer);
    subscribeTimer = undefined;
    sync?.dispose();
    connection?.dispose();
    sync = null;
    connection = null;
    connectionLive = false;
    visible = [];
    subscribed = [];
    seenAt.clear();
    sentSectionsKey = '';
    lastSubscribeAt = Number.NEGATIVE_INFINITY;
    roundRobin = 0;
    closeCode = null;
  };

  return async function handle(raw: unknown): Promise<void> {
    const parsed = ToWorker.safeParse(raw);
    if (!parsed.success) return fail(`메시지가 틀렸다: ${parsed.error.issues[0]?.message}`);
    const m = parsed.data;
    try {
      if (m.type === 'init') {
        stopStream();
        admission = m.admission ?? null;
        snapshotUrl = m.snapshotUrl ?? null;
        hidden = false;
        lastFullAt = Number.NEGATIVE_INFINITY;
        fullFailed = false;
        refreshDenied = false;
        const gen = streamGen;
        canvas = m.canvas as unknown as Canvas;
        size(m.width, m.height, m.dpr);
        const ctx = getCtx(m.canvas);
        // 좌석맵 파일은 공개 정적 파일(자격 증명 없음, immutable). 스냅샷은 팬 쿠키와 입장 토큰으로 받는다(openapi seatmap-snapshot)
        const headers: Record<string, string> = {};
        if (m.admission) {
          headers['X-Admission-Token'] = m.admission.token;
          if (m.admission.ephemeralKey) headers['X-Client-Ephemeral-Key'] = m.admission.ephemeralKey;
        }
        const askedAt = host.now();
        const [layoutRes, snapRes] = await Promise.all([
          host.fetch(m.layoutUrl, { credentials: 'omit', signal: timeoutSignal() }),
          m.snapshotUrl ? host.fetch(m.snapshotUrl, { credentials: 'include', headers, cache: 'no-store', signal: timeoutSignal() }) : Promise.resolve(null),
        ]);
        // 스냅샷을 먼저 본다: 401·403은 예매 시간이 끝난 것이라 좌석맵 파일 오류보다 앞선다
        if (snapRes && !snapRes.ok) throw await failed('snapshot', snapRes);
        if (!layoutRes.ok) throw await failed('layout', layoutRes);
        let file = (await layoutRes.json()) as SeatMapColumnsFile;
        const snapBytes = snapRes ? await snapRes.arrayBuffer() : undefined;
        // 스냅샷의 판이 받은 좌석맵과 다르면 그 판의 파일을 한 번 다시 받는다(§4.4.2). 그래도 다르면 엔진이 오류로 알린다
        if (snapBytes) {
          const want = decodeSnapshot(snapBytes).layoutVersion;
          const again = want === file.layoutVersion ? undefined : layoutUrlAt(m.layoutUrl, want);
          if (again) {
            const res = await host.fetch(again, { credentials: 'omit', signal: timeoutSignal() });
            if (!res.ok) throw await failed('layout', res);
            file = (await res.json()) as SeatMapColumnsFile;
          }
        }
        // 엔진은 파일을 다 받은 뒤에 만든다(그 전에 온 카메라·고르기는 무시한다)
        engine?.cache.clear();
        const e = new SeatMapEngine({
          ctx,
          width: pendingViewport?.w ?? m.width,
          height: pendingViewport?.h ?? m.height,
          dpr: pendingViewport?.dpr ?? m.dpr,
          theme: m.theme,
          bitmaps,
          tierRank: pendingTiers?.tierRank ?? m.tierRank,
          tierNames: pendingTiers?.tierNames ?? m.tierNames,
        });
        e.load(file, snapBytes);
        for (const seatId of m.mineSeatIds ?? []) e.setMine(seatId, true);
        engine = e;
        toldStates = null;
        // 첫 그림의 스냅샷도 전체 스냅샷이다. 그린 때가 아니라 청한 때부터 30초를 센다
        if (snapBytes && gen === streamGen) lastFullAt = askedAt;
        lastView = '';
        engine.draw();
        const drawnAt = host.now();
        // 그린 것이 화면에 나간 시각: 다음 화면 갱신 뒤를 첫 그림 시각으로 본다(성능 추적의 화면 제시와 맞춰 보는 일은 HOT-120)
        await host.nextFrame();
        host.post({ type: 'ready', firstPaintAt: host.now(), drawnAt, layoutVersion: engine.L.layoutVersion, seatCount: engine.L.N, sectionCount: engine.L.S, restrictedViewSeats: restrictedViewSeatsOf(engine.L) });
        notifyView();
        return;
      }
      if (m.type === 'dispose') {
        stopStream();
        engine?.cache.clear();
        engine = null;
        listed = null;
        canvas = null;
        hoverPoint = null;
        hoverPosted = '';
        admission = null;
        snapshotUrl = null;
        return;
      }
      if (m.type === 'viewport') {
        size(m.w, m.h, m.dpr);
        if (!engine) pendingViewport = { w: m.w, h: m.h, dpr: m.dpr };
      }
      if (m.type === 'tiers' && !engine) pendingTiers = { ...(m.tierRank ? { tierRank: m.tierRank } : {}), ...(m.tierNames ? { tierNames: m.tierNames } : {}) };
      if (!engine) return;
      switch (m.type) {
        case 'stream': {
          // 첫 그림 뒤 한 번만 연다(두 번 보내도 소켓은 하나, T1). 입장 토큰은 init의 admission을 쓴다
          if (connection) break;
          if (!admission || !snapshotUrl) {
            fail('입장 토큰이나 스냅샷 주소가 없어 실시간 연결을 열 수 없다');
            break;
          }
          const e = engine;
          closeCode = null;
          sync = createDeltaSync({
            engine: e,
            fetchSection: fetchSectionSnapshot,
            subscribed: () => subscribed,
            random,
            now: () => host.now(),
            setTimer,
            clearTimer,
            onApplied,
            onSnapshotApplied,
            onError: (err) => fail(err),
            onFatal: (kind, err) => (kind === 'unauthorized' ? deny(err) : fail(new Error(`좌석 실시간 연결의 좌석맵 판이 다르다: ${String((err as Error)?.message ?? err)}`))),
          });
          const conn = createSeatConnection({
            url: m.url,
            getToken: () => ({ token: admission!.token, expiresAtMs: m.expiresAtMs }),
            openSocket: (url, protocols) => (host.openSocket ? host.openSocket(url, protocols) : (new WebSocket(url, protocols) as unknown as SeatSocket)),
            now: () => host.now(),
            serverNow: () => (host.serverNow ? host.serverNow() : Date.now()),
            setTimer,
            clearTimer,
            random,
            // 한 번도 열리지 못한 닫힘이 이어지면 HTTP로 토큰을 확인한다(ADR-0240). 스냅샷 경로를 쓴다
            probeAuth: async () => {
              try {
                const res = await host.fetch(snapshotUrl!, { credentials: 'include', headers: admissionHeaders(), cache: 'no-store', signal: timeoutSignal() });
                return res.status === 401 || res.status === 403 ? 'rejected' : res.ok ? 'ok' : 'unknown';
              } catch {
                return 'unknown';
              }
            },
            onState: (state, detail) => {
              // 연결을 맺은 뒤의 4401은 서버가 본 토큰 만료다(§4.4.1). 화면은 '예매 시간이 끝났습니다'(ended)로 간다
              let d: StateDetail = detail;
              if (state === 'ended' && detail && 'reason' in detail && detail.reason === 'token-invalid' && closeCode === 4401) d = { reason: 'token-expired' };
              host.post({ type: 'connection', state, ...(d ?? {}) });
              if (state === 'live') {
                connectionLive = true;
                scheduleRefresh();
              } else if (state === 'ended') {
                connectionLive = false;
                stopRefresh();
              } else {
                // 연결이 아직 맺어지지 않았거나 다시 붙는 중: 5초 전체 스냅샷으로 좌석 상태를 보정한다
                connectionLive = false;
                scheduleRefresh();
              }
            },
            onFrame: (frame) => {
              if (frame.type !== 'delta') return;
              sync?.onDelta(frame);
              // 그린 시각(보정 시계) − (serverTimeMs − maxWaitMs). 시계 표본이 나빠 음수가 나올 수 있어 0 아래는 0으로 본다
              const ms = deltaE2eMs(frame, host.now(), conn.clock);
              if (ms !== undefined) host.post({ type: 'metrics', deltaE2eMs: Math.max(0, ms) });
            },
            onResubscribed: (sections) => sync?.resync(sections),
            onClose: (code) => {
              closeCode = code;
            },
            onError: (err) => fail(err),
          });
          connection = conn;
          conn.start();
          evaluate();
          break;
        }
        case 'visibility':
          hidden = !m.visible;
          if (hidden) stopRefresh();
          else if (connection) {
            // 다시 보인 때를 5초 차례 하나로 보고 5초를 새로 센다: 전체 보기는 바로 받고, 좌석 단계이고 live면 30초 규칙을 따른다(§5.2)
            stopRefresh();
            refreshOnce();
          }
          break;
        case 'viewport':
          engine.resize(m.w, m.h, m.dpr);
          draw();
          evaluate();
          break;
        case 'camera':
          cancelSmoothZoom();
          engine.setCamera(m.zoom, m.x, m.y);
          draw();
          evaluate();
          break;
        case 'zoomBy':
          if (m.smooth === true) {
            const log = Math.log(m.factor);
            const x = m.x ?? viewW / 2;
            const y = m.y ?? viewH / 2;
            if (!smoothZoom) smoothZoom = { logRemaining: log, x, y };
            else {
              smoothZoom.logRemaining += log;
              smoothZoom.x = x;
              smoothZoom.y = y;
            }
            void runSmoothZoom();
          } else {
            cancelSmoothZoom();
            engine.zoomBy(m.factor, m.x, m.y);
            await drawSoon();
            evaluate();
          }
          break;
        case 'pan':
          cancelSmoothZoom();
          engine.panBy(m.dx, m.dy);
          await drawSoon();
          evaluate();
          break;
        case 'tiers':
          engine.setTiers(m.tierRank, m.tierNames);
          draw();
          break;
        case 'fit':
          cancelSmoothZoom();
          engine.fitAll();
          draw();
          evaluate();
          break;
        case 'focusSection':
          cancelSmoothZoom();
          if (m.section < engine.L.S) {
            engine.focusSection(m.section);
            draw();
            evaluate();
          }
          break;
        case 'pointer':
          if (m.kind === 'move' || m.kind === 'leave') {
            hoverPoint = m.kind === 'move' ? { x: m.x, y: m.y } : null;
            if (syncHover()) await drawSoon();
            break;
          }
          if (m.kind !== 'up') break;
          if (host.now() - zoomedAt < AFTER_ZOOM_GUARD_MS) {
            host.post({ type: 'hit', seatIndex: -1, seatId: null, label: null, tier: null });
            break;
          }
          // 전체 배치도에서도 좌석을 먼저 찾아 바로 고른다. 좌석이 아닌 구역 빈 곳을 누르면 그 구역으로 확대한다
          {
            const h = engine.hit(m.x, m.y);
            // 표시를 보지 못한 채 고르지 않게, 시야 제한 좌석은 먼저 키워 보인다(ADR-0720)
            if (h.seatIndex >= 0 && engine.canSelect(h.seatIndex) && engine.hidesRestrictedView(h.seatIndex)) {
              engine.revealSeat(h.seatIndex);
              zoomedAt = host.now();
              draw();
              evaluate();
              host.post({ type: 'hit', seatIndex: -1, seatId: null, label: null, tier: null });
              break;
            }
            if (h.seatIndex >= 0) {
              // 화면이 한도를 세려면 고를 수 있는 좌석인지 알아야 한다(판매·선택 불가·판매 제외는 select를 무시한다)
              host.post({ type: 'hit', ...h, selectable: engine.canSelect(h.seatIndex), ...(engine.isRecentlyReleased(h.seatIndex, Date.now()) ? { recent: true } : {}) });
              break;
            }
            if (engine.level() === 'overview') {
              const s = engine.sectionAt(m.x, m.y);
              if (s >= 0) {
                engine.focusSection(s);
                zoomedAt = host.now();
                draw();
                evaluate();
              }
            }
            host.post({ type: 'hit', seatIndex: -1, seatId: null, label: null, tier: null });
          }
          break;
        case 'released': {
          for (const s of m.seats) engine.markReleased(s.seatId, s.untilMs);
          draw();
          // 풀리는 때에 맞춰 다시 그린다
          const again = () => {
            const next = engine?.pruneReleased(Date.now());
            draw();
            if (next !== undefined) setTimeout(again, Math.max(50, next - Date.now()));
          };
          const next = engine.pruneReleased(Date.now());
          if (next !== undefined) setTimeout(again, Math.max(50, next - Date.now()));
          break;
        }
        case 'setMine': {
          const changed: number[] = [];
          for (const id of m.seatIds) {
            const k = engine.seatIndexOf(id);
            if (k < 0) continue;
            const before = listStateOf(engine, k);
            engine.setMine(id, m.on);
            if (listStateOf(engine, k) !== before) changed.push(k);
          }
          draw();
          postListChanges(engine, changed);
          break;
        }
        case 'resyncSeats': {
          // 좌석 경합 409: 화면이 옛 상태라는 신호다. 그 좌석들의 구역만 바로 다시 받는다(모르는 좌석은 무시, 스트림 전이면 sync가 없다)
          const e = engine;
          const known = m.seatIds.map((id) => e.seatIndexOf(id)).filter((k) => k >= 0);
          sync?.resync(known.map((k) => sectionOf(e.L, k).section));
          break;
        }
        case 'select':
          // 고를 수 있는 좌석만(가능 상태, 판매 제외 아님). 이미 고른 좌석은 풀 수 있다
          if (engine.canSelect(m.seatIndex)) {
            engine.toggleMine(m.seatIndex);
            draw();
            const seats: number[] = [];
            for (let k = 0; k < engine.L.N; k++) if (engine.isMine(k)) seats.push(k);
            host.post({ type: 'selection', seatIndexes: seats });
            postListChanges(engine, [m.seatIndex]);
          }
          break;
        case 'theme':
          engine.setTheme(m.theme);
          draw();
          break;
        case 'listSections': {
          const e = engine;
          host.post({ type: 'sectionList', sections: e.L.file.sections.map((sec, section) => ({ section, name: sec.name, status: sectionStatus(e.L, e.state, section).status })) });
          break;
        }
        case 'listSection': {
          listed = m.section !== null && m.section < engine.L.S ? m.section : null;
          toldStates = null;
          if (listed !== null) postSectionState(listed);
          break;
        }
      }
    } catch (e) {
      fail(e);
    }
  };
}

/** OffscreenCanvas로 구역 비트맵을 만든다(Worker와, OffscreenCanvas가 있는 메인 스레드) */
export const offscreenBitmaps: BitmapFactory = {
  create(w, h) {
    const oc = new OffscreenCanvas(w, h);
    const ctx = oc.getContext('2d') as unknown as Ctx2D;
    return {
      ctx,
      finish: () => {
        // 캔버스를 그대로 쥐어 바뀐 좌석만 덧칠한다. 버릴 때는 크기를 0으로 줄여 메모리를 바로 돌려준다
        const close = () => {
          oc.width = 0;
          oc.height = 0;
        };
        return { image: oc, close, live: true };
      },
    };
  },
};

// Worker로 실릴 때만 메시지 처리기를 단다(시험·메인 스레드 대체가 가져올 때는 달지 않는다)
declare const WorkerGlobalScope: unknown;
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined') {
  const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown, t?: Transferable[]): void; requestAnimationFrame?: (cb: () => void) => void };
  const handle = createHandler(
    {
      post: (m, t) => scope.postMessage(m, t ?? []),
      fetch: (u, init) => fetch(u, init),
      nextFrame: () => new Promise((ok) => (scope.requestAnimationFrame ? scope.requestAnimationFrame(() => ok()) : setTimeout(ok, 0))),
      now: () => performance.timeOrigin + performance.now(),
    },
    (canvas) => (canvas as OffscreenCanvas).getContext('2d') as unknown as Ctx2D,
    offscreenBitmaps,
  );
  scope.onmessage = (e) => void handle(e.data);
}
