// 스캐너 실제 연결 고리(offline-gate §6.2~§6.5, ADR-0521). 한 문서에서 한 번만 뜨고, 화면들이 이 값(LiveView)을 함께 본다.
// React를 모르므로 훅이 구독한다. 규칙은 순수 모듈이 갖고 여기서는 잇기만 한다.
// - 근무 준비: shift → package → shift(배치 판). 실패의 갈래는 start-outcome.ts가 정한다.
// - 목록: `peaket-scanner`에 저장하고 60초마다 변경분을 반영한다. 읽지 못한 키가 있거나 서버가 알리면 다음 동기화에 전체 목록.
// - 판정·예외 통과: 큐에 쓴 뒤 결과를 보이고 uploader가 올린다. 로그인하지 않은 동안의 올리기·마감 보고는 device-loop.ts다.
import { SCANNER_API_ORIGIN } from '../../../shared/api/config';
import { ScannerApi, ScannerApiError, type GateFlagView, type ScannerChangesResponse, type ScannerShiftResponse, type ScannerStaleDevice } from '../../../shared/api/client';
import type { DpopKey } from '../../../shared/api/dpop';
import { clearStaffToken, ensureDeviceKey, readStaffSession, saveStaffSession, sessionExpired, type StaffSession } from '../../../shared/api/key-store';
import { reloginRequired, serverClockOffsetMs, sessionTerminatedOf, syncChangePages } from '../../../shared/api/live';
import { isBoxOfficeStaff, isLeadStaff, type ScannerStaff } from '../../../shared/api/staff';
import { createSameQrFilter, eventIdOf, type JudgeInput, type JudgeOutcome, type OverrideInput, runOverride, runScan, scannerSessionIdOf, VERIFY_WINDOW_MS, VerifyMode } from '../../../features/ticket-scan';
import { applyChangePage, type EntryState, openPackageStore, type PackageState, packageStateOf, type PackageStore, type Placement, withLocalEntry } from '../../../entities/event-package';
import { openScanQueue, type ScanQueue } from '../../../entities/scan-record';
import { applyWaitingUpdate, appVersionGate, getServiceWorkerRegistration, packageRefetchAfterUpdate, parseServiceWorkerWorkerMessage, type ScannerSwWorkerMessage } from '../../../features/app-update';
import { BackgroundSyncGuard, logoutAfterFlush, QueueReporter, ScanUploader, type UploadState, withUploadLock } from '../../../features/scan-sync';
import { judgeRum } from '../../../shared/telemetry/judge-rum';
import { APP_VERSION } from '../../../shared/lib/app-version';
import { idleView, NO_CHECKS, type LiveBlocked, type LiveVerdict, type LiveView, type ManualChecks } from './live-view';
import { navigate } from '../../../shared/lib/router';
import { RESULT_HOLD_MS } from './scan-live-state';
import { sessionEndOf, type SessionEnd } from './session-end';
import { startOutcomeOf, type StartBlocked } from './start-outcome';
import { createWakeLock, type WakeLock } from './wake-lock';

const LOGIN_PATH = '/login?live=1';
const CHANGES_INTERVAL_MS = 60_000;
/** 화면에 두는 최근 판정 수 [가정] */
const RECENT_MAX = 10;
/** 역할 유효 끝 = 공연 종료 + 2시간(offline-gate §7.3) */
const ROLE_AFTER_EVENT_MS = 2 * 3_600_000;
/** 회차가 끝난 뒤 저장한 목록을 두는 시간 [가정](docs/frontend.md §3.8) */
const PACKAGE_KEEP_MS = 24 * 3_600_000;
/** 429에 Retry-After가 없을 때 기다리는 초. 한도가 60초 창이다 */
const DEFAULT_RETRY_AFTER_SEC = 60;

/**
 * 로그인 한 번의 값. 로그아웃·재로그인·다시 준비하기면 통째로 버린다.
 * 늦게 끝난 일은 자기 세션이 아직 지금 세션인지(#alive) 보고, 아니면 아무것도 바꾸지 않는다.
 */
interface Session {
  readonly token: string;
  readonly eventId: string | undefined;
  readonly scannerSessionId: string | undefined;
  readonly storedStaff: ScannerStaff | undefined;
  readonly key: DpopKey;
  readonly api: ScannerApi;
  readonly store: PackageStore;
  readonly queue: ScanQueue;
  readonly verify: VerifyMode;
  readonly isSameQr: (raw: string, nowMs: number) => boolean;
  clockOffsetMs: number | undefined;
  shift?: ScannerShiftResponse;
  /** 이 세션에서 서버에게 받은 배치(근무 준비나 변경분). 저장소에서 읽은 배치는 넣지 않는다 */
  placement?: Placement;
  state?: PackageState;
  minAppVersion?: string;
  lastChangesAtMs?: number;
  needsResync: boolean;
  reachable: boolean;
  flags: GateFlagView[];
  staleDevices: ScannerStaleDevice[];
  upload: UploadState;
  uploader?: ScanUploader;
  queueReporter?: QueueReporter;
  recent: LiveVerdict[];
  /** 도는 동기화와, 그것이 끝나면 돌 동기화 하나 */
  syncing?: Promise<void>;
  nextSync?: Promise<void>;
  /** 메모리의 목록 가운데 기기에 쓰지 못한 것이 있다. 다음 동기화가 다시 저장한다 */
  unsaved: boolean;
  /** 기기에 적어 둔 목록 지울 때(서버 시각, ms) */
  packageExpiresAtMs?: number;
  /** 카메라가 읽은 QR을 판정하는 중이다. 그동안 읽은 글자는 버린다 */
  judging: boolean;
  /** 이상 표시를 다시 받은 차례. 늦게 온 앞 답을 버린다 */
  flagsNo: number;
  /** 판정과 예외 통과를 한 줄로 세운다. 목록을 저장하는 일은 이 줄에 서지 않는다 */
  chain: Promise<unknown>;
}

class LiveRuntime {
  #view: LiveView = idleView();
  readonly #listeners = new Set<() => void>();
  #session: Session | undefined;
  /** 세션이 만들어지기 전의 시작도 버릴 수 있게 세는 번호 */
  #launchNo = 0;
  #verdictTimer: ReturnType<typeof setTimeout> | undefined;
  #verifyTimer: ReturnType<typeof setTimeout> | undefined;
  #changesTimer: ReturnType<typeof setInterval> | undefined;
  #browserBound = false;
  /** 준비 점검에서 고른 것과 그 회차. 근무 준비를 다시 해도(restart) 같은 회차면 남는다 */
  #checks: { eventId: string | undefined; checks: ManualChecks } | undefined;
  #wakeLock: WakeLock | undefined;

  /** 로그아웃한 세션을 저장한 뒤 부른다. 서버에 알리는 것은 DeviceSync가 한다 */
  onSignedOut: (() => void) | undefined;

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  snapshot = (): LiveView => this.#view;

  /** 지금 세션의 근무 준비 응답. 연결 없이 시작했거나 로그아웃했으면 없다 */
  get #shift(): ScannerShiftResponse | undefined {
    return this.#session?.shift;
  }

  /** 로그인한 실행 고리가 큐를 맡고 있는가. 거짓이면 DeviceSync가 올린다 */
  active(): boolean {
    return this.#view.mode === 'loading' || this.#session?.uploader !== undefined;
  }

  /** 현장 관리(SCR-052)와 매표소가 부를 API와 회차. 로그인 전이면 undefined */
  manageContext(): { api: ScannerApi; eventId: string } | undefined {
    const session = this.#session;
    const eventId = this.#shift?.eventId ?? session?.eventId;
    return session && eventId !== undefined ? { api: session.api, eventId } : undefined;
  }

  // ---- 시작과 끝 ----

  /** 아직 뜨지 않았으면 뜬다 */
  ensure(): void {
    if (this.#view.mode === 'idle') this.#launch();
  }

  /** 근무 준비를 다시 한다(배치 다시 확인·목록 다시 받기·다시 시도) */
  restart(): void {
    if (this.#view.mode === 'loading') return;
    this.#dropSession();
    this.#launch();
  }

  /** 새 승인. 돌던 앞 사람의 세션을 먼저 끝내고 저장해, 다음 화면이 새 세션으로 뜨게 한다(교대) */
  async signIn(session: StaffSession): Promise<void> {
    this.#leave();
    await saveStaffSession(session);
  }

  /** 승인 화면의 로그아웃. 돌던 세션도 함께 끝낸다. 남은 기록은 DeviceSync가 올린다 */
  async signOut(): Promise<void> {
    this.#leave();
    await this.#rememberSignOut((await readStaffSession())?.token);
    await clearStaffToken().catch(() => undefined);
    this.onSignedOut?.();
  }

  /** 서버에도 끝낼 세션을 적어 둔다. 적지 못해도 기기의 로그아웃은 막지 않는다 */
  async #rememberSignOut(token: string | undefined): Promise<void> {
    const signedOutSessionId = token === undefined ? undefined : scannerSessionIdOf(token);
    if (signedOutSessionId === undefined) return;
    await openPackageStore()
      .then((store) => store.setMeta({ signedOutSessionId }))
      .catch(() => undefined);
  }

  #launch(): void {
    const launchNo = ++this.#launchNo;
    // 앞 세션의 값은 남기지 않는다. 다시 준비하는 동안 화면이 사라지지 않게 로그인 여부와 사람만 잇는다
    const { wakeLock, authenticated, staff, ended } = this.#view;
    this.#view = idleView({ mode: 'loading', wakeLock, authenticated, staff, ended });
    this.#notify();
    this.#start(launchNo).catch(() => {
      // 기기 저장소·키를 열지 못했다. 까닭과 상관없이 판정을 열지 않고 다시 시도하게 한다
      if (launchNo === this.#launchNo) this.#block({ kind: 'blocked', setupState: '준비 중' });
    });
  }

  async #start(launchNo: number): Promise<void> {
    const launched = () => launchNo === this.#launchNo;
    const saved = await readStaffSession();
    if (!launched()) return;
    if (!saved || sessionExpired(saved, Date.now())) {
      await clearStaffToken().catch(() => undefined);
      if (!launched()) return;
      const ended = saved ? sessionEndOf({ deviceRevoked: false, validUntil: saved.staff?.validUntil, serverNowMs: Date.now() }) : undefined;
      this.#toLogin(ended, { replace: true });
      return;
    }
    this.#bindBrowser();
    this.#wakeLock?.start();
    this.#set({ authenticated: true, ended: undefined, ...(saved.staff ? { staff: saved.staff } : {}) });

    const [key, store, queue] = await Promise.all([ensureDeviceKey(), openPackageStore(), openScanQueue()]);
    const [meta, storedPackage, pending] = await Promise.all([store.meta(), store.load(), queue.count()]);
    if (!launched()) return;
    const session: Session = {
      token: saved.token,
      eventId: eventIdOf(saved.token),
      scannerSessionId: scannerSessionIdOf(saved.token),
      storedStaff: saved.staff,
      key,
      api: new ScannerApi({ origin: SCANNER_API_ORIGIN, key, token: saved.token, now: () => Date.now() + (session.clockOffsetMs ?? 0) }),
      store,
      queue,
      verify: new VerifyMode(),
      isSameQr: createSameQrFilter(),
      clockOffsetMs: meta.clockOffsetMs,
      needsResync: false,
      reachable: true,
      flags: [],
      staleDevices: [],
      upload: { pending, failed: false },
      recent: [],
      unsaved: false,
      judging: false,
      flagsNo: 0,
      chain: Promise.resolve(),
    };
    this.#session = session;
    // 매표 담당은 배치도 티켓 목록도 받지 않는다. 남은 스캔 기록은 DeviceSync가 올린다(ADR-0648)
    if (isBoxOfficeStaff(saved.staff)) {
      this.#set({ mode: 'live' });
      return;
    }
    // 앞 회차의 목록·입장 상태는 쓰지 않는다. 남은 큐 기록은 그대로 두고 올린다
    const stored = storedPackage !== undefined && storedPackage.eventId === session.eventId ? storedPackage : undefined;
    try {
      await this.#prepare(session, stored);
    } catch (error) {
      if (!this.#alive(session)) return;
      if (this.#leaveOrBlock(session, error, stored)) return;
      const placement = session.placement ?? stored?.placement;
      if (!stored || session.clockOffsetMs === undefined || !placement?.gateZone) {
        this.#block({ kind: 'blocked', setupState: '준비 중' });
        return;
      }
      session.state = { ...stored, placement, reentryAllowed: session.shift?.reentryAllowed ?? stored.reentryAllowed };
      // 목록까지 받아야 준비가 끝난 것이다. 다음 동기화가 다시 받는다
      session.needsResync = true;
      session.lastChangesAtMs = Date.parse(stored.versionVector.issuedAt) - session.clockOffsetMs;
    }
    if (this.#alive(session)) this.#run(session);
  }

  /** 근무 준비 한 번. 서버에 닿지 못하거나 거절되면 던진다 */
  async #prepare(session: Session, stored: PackageState | undefined): Promise<void> {
    const first = await session.api.shift();
    this.#receiveShift(session, first);
    const pkg = await session.api.package(first.eventId);
    this.#measure(session, pkg.serverTime);
    const settled = await this.#shiftAfterPackage(session);
    session.minAppVersion = pkg.minAppVersion;
    if (!this.#alive(session)) return;
    const known = session.state ?? stored;
    const local = known?.eventId === pkg.eventId ? known : undefined;
    session.state = packageStateOf(pkg, session.placement ?? placementOf(first), local?.entries);
    session.lastChangesAtMs = Date.now();
    session.reachable = true;
    session.needsResync = !settled;
    await Promise.all([this.#saveState(session), this.#saveMeta(session)]);
    await this.#refreshFlags(session);
  }

  /**
   * 목록 뒤에 근무 준비를 한 번 더 받는다. 목록의 번호보다 앞선 배치 변경분은 다시 오지 않으므로 그 배치를 여기서 받는다
   * (offline-gate §6.3). 받았으면 참이다. 연결 끊김·5xx·한도면 거짓이고, 부르는 쪽이 다음 동기화에 이어 하게 남긴다.
   * 서버가 거절하면 던진다. 그때는 아는 근무 준비가 없는 것이라 판정을 닫는다.
   */
  async #shiftAfterPackage(session: Session): Promise<boolean> {
    try {
      this.#receiveShift(session, await session.api.shift());
      return true;
    } catch (error) {
      if (!(error instanceof ScannerApiError) || error.status >= 500 || error.status === 429) return false;
      session.shift = undefined;
      throw error;
    }
  }

  /**
   * 받은 근무 준비를 쓴다. 배치의 판은 이 세션에서 받은 것끼리만 견준다(변경분이 더 새 배치를 먼저 알렸을 수 있다).
   * 저장소에서 읽은 배치는 판이 더 커도 버린다. 기기를 다시 등록하면 판이 1부터 다시 시작한다
   */
  #receiveShift(session: Session, shift: ScannerShiftResponse): void {
    this.#measure(session, shift.serverTime);
    const received = placementOf(shift);
    const placement = session.placement && session.placement.version > received.version ? session.placement : received;
    session.shift = shift;
    session.placement = placement;
    if (!session.state) return;
    session.state = { ...session.state, placement, reentryAllowed: shift.reentryAllowed };
    session.unsaved = true;
  }

  #run(session: Session): void {
    session.uploader = this.#uploaderOf(session);
    session.queueReporter = new QueueReporter({
      api: { queueReport: async (eventId, pendingUploads) => void (await session.api.queueReport(eventId, pendingUploads)) },
      eventId: () => this.#shift?.eventId,
    });
    this.#changesTimer = setInterval(() => void this.syncChanges(), CHANGES_INTERVAL_MS);
    this.#set({ mode: 'live' });
    if (session.upload.pending > 0) void this.flushNow();
  }

  #uploaderOf(session: Session): ScanUploader {
    const syncGuard = new BackgroundSyncGuard({ register: registerBackgroundSync });
    let token: string | undefined = session.token;
    return new ScanUploader({
      queue: session.queue,
      port: {
        upload: (batch, { withToken }) =>
          new ScannerApi({
            origin: SCANNER_API_ORIGIN,
            key: session.key,
            token: withToken ? token : undefined,
            now: () => Date.now() + (session.clockOffsetMs ?? 0),
          }).uploadScans(batch as Record<string, unknown>[]),
      },
      sessionEventId: () => session.eventId,
      exclusive: withUploadLock,
      hasToken: async () => token !== undefined,
      clearToken: async () => {
        token = undefined;
        await this.#clearTokenOf(session);
      },
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      onState: (upload) => {
        if (!this.#alive(session)) return;
        const previousPending = session.upload.pending;
        session.upload = upload;
        void session.queueReporter?.note({ previousPending, nextPending: upload.pending });
        if (upload.failed && upload.pending > 0) void syncGuard.onFailure(upload);
        else syncGuard.reset();
        this.#publish();
      },
      onResync: () => {
        session.needsResync = true;
        this.#publish();
      },
      onSignedOut: () => {
        // 같은 묶음의 '토큰 없이 한 번 더'(O-T21 ③)는 이 업로더가 이어서 보낸다
        queueMicrotask(() => this.#endSession(session, { deviceRevoked: false }));
      },
    });
  }

  /** 서버가 끝낸 세션이면 로그인 화면으로, 거절한 답이면 막힌 화면으로 간다. 서버에 닿지 못한 것이면 거짓이다 */
  #leaveOrBlock(session: Session, error: unknown, stored: PackageState | undefined): boolean {
    const outcome = startOutcomeOf({ error, stored, sessionEventId: session.eventId });
    session.reachable = error instanceof ScannerApiError;
    if (outcome.kind === 'offline') return false;
    if (outcome.kind === 'relogin') void this.#expire(session, { deviceRevoked: false });
    else this.#block(outcome, error);
    return true;
  }

  #block({ setupState, retryAfterSec }: StartBlocked, error?: unknown): void {
    const blocked: LiveBlocked = {
      setupState,
      ...(setupState === '목록 받기 제한' ? { retryAtMs: Date.now() + (retryAfterSec ?? DEFAULT_RETRY_AFTER_SEC) * 1_000 } : {}),
      ...(error instanceof ScannerApiError && error.type === 'device-unregistered' ? { unregistered: true } : {}),
    };
    this.#stopTimers();
    // 막힌 동안의 큐는 DeviceSync가 올린다
    this.#session?.uploader?.stop();
    if (this.#session) this.#session.uploader = undefined;
    this.#set({ mode: 'blocked', blocked, verdict: undefined });
  }

  /** 화면이 직접 부른 요청의 실패. 서버가 끝낸 세션이면 로그인 화면으로 보내고 참을 준다 */
  endIfRefused(error: unknown): boolean {
    const session = this.#session;
    if (!session || !(error instanceof ScannerApiError)) return false;
    const deviceRefused = error.type === 'device-revoked' || error.type === 'device-unregistered';
    if (!deviceRefused && !reloginRequired(error.status, error.type)) return false;
    void this.#expire(session, { deviceRevoked: error.type === 'device-revoked' });
    return true;
  }

  /** 저장한 토큰을 지우고 세션을 끝낸다 */
  async #expire(session: Session, why: { deviceRevoked: boolean }): Promise<void> {
    await this.#clearTokenOf(session);
    this.#endSession(session, why);
  }

  /** 저장한 토큰이 그 세션의 것일 때만 지운다. 늦게 끝난 앞 세션이 새로 승인한 사람을 로그아웃시키지 않는다 */
  async #clearTokenOf(session: Session): Promise<void> {
    if ((await readStaffSession())?.token === session.token) await clearStaffToken().catch(() => undefined);
  }

  #endSession(session: Session, { deviceRevoked }: { deviceRevoked: boolean }): void {
    if (!this.#alive(session)) return;
    this.#toLogin(sessionEndOf({ deviceRevoked, validUntil: staffOf(session)?.validUntil, serverNowMs: Date.now() + (session.clockOffsetMs ?? 0) }));
  }

  /** 세션 값을 모두 버리고 로그인 화면으로 간다. 기기 키·저장소·남은 큐는 그대로 둔다 */
  #toLogin(ended: SessionEnd | undefined, options?: { replace: boolean }): void {
    this.#leave(ended);
    navigate(LOGIN_PATH, options);
  }

  #leave(ended?: SessionEnd): void {
    this.#dropSession();
    this.#checks = undefined;
    this.#wakeLock?.stop();
    this.#launchNo += 1;
    this.#view = idleView({ wakeLock: this.#view.wakeLock, ...(ended ? { ended } : {}) });
    this.#notify();
  }

  #dropSession(): void {
    this.#stopTimers();
    this.#session?.uploader?.stop();
    this.#session = undefined;
  }

  #stopTimers(): void {
    clearInterval(this.#changesTimer);
    clearTimeout(this.#verdictTimer);
    clearTimeout(this.#verifyTimer);
  }

  #alive(session: Session): boolean {
    return this.#session === session;
  }

  /** 로그아웃: 온라인이면 큐를 10초까지 올린 뒤 토큰을 지운다(7.4.4). 남은 기록은 DeviceSync가 기기 인증으로 올린다 */
  async logout(): Promise<void> {
    if (this.#view.loggingOut) return;
    const session = this.#session;
    this.#set({ loggingOut: true });
    const clearToken = async () => {
      await this.#rememberSignOut(session?.token ?? (await readStaffSession())?.token);
      await (session ? this.#clearTokenOf(session) : clearStaffToken().catch(() => undefined));
    };
    if (session?.uploader) await logoutAfterFlush({ uploader: session.uploader, online: navigator.onLine, queue: session.queue, clearToken, now: () => Date.now() });
    else await clearToken();
    // 올리는 사이 서버가 세션을 끝냈으면 그 길이 이미 로그인 화면으로 갔다
    if (this.#session === session) this.#toLogin(undefined);
    this.onSignedOut?.();
  }

  // ---- 브라우저 사건 ----

  #bindBrowser(): void {
    if (this.#browserBound) return;
    this.#browserBound = true;
    this.#wakeLock = createWakeLock({ api: navigator.wakeLock, onStatus: (wakeLock) => this.#set({ wakeLock }) });
    window.addEventListener('online', () => {
      // 서버에 닿지 못해 멈춘 근무 준비는 연결이 돌아오면 저절로 다시 한다
      if (this.#view.blocked?.setupState === '준비 중') this.restart();
      else void this.syncNow();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      this.#wakeLock?.visible();
      void this.syncNow();
    });
    navigator.serviceWorker?.addEventListener('message', (event: MessageEvent) => {
      const message = parseServiceWorkerWorkerMessage(event.data);
      if (message) void this.#onBackgroundUpload(message);
    });
  }

  /** 서비스 워커가 백그라운드에서 올린 결과를 화면의 대기 수·다시 받기에 잇는다 */
  async #onBackgroundUpload(message: ScannerSwWorkerMessage): Promise<void> {
    const session = this.#session;
    if (!session) return;
    const pending = await session.queue.count();
    session.upload = { ...session.upload, pending, ...(message.stopped !== undefined ? { stopped: message.stopped } : {}) };
    if (message.resyncRequired) session.needsResync = true;
    this.#publish();
  }

  // ---- 동기화 ----

  /** 준비 보고. 이 회차의 마감 보고 시각도 적어 둔다. 실패해도 화면은 스캔으로 넘어간다 */
  async reportReadiness(): Promise<void> {
    const session = this.#session;
    if (!session?.state || session.clockOffsetMs === undefined) return;
    await this.#noteCloseReport(session).catch(() => undefined);
    const pendingUploads = await session.queue.count();
    await session.queueReporter?.reportFirstReady(pendingUploads);
    await session.api.readiness({ packageSeq: session.state.lastSeq, clockOffsetMs: session.clockOffsetMs, pendingUploads }).catch(() => undefined);
  }

  /** 역할 유효 끝 뒤에 DeviceSync가 큐 비움을 보고하게 적는다(offline-gate §7.3). 같은 회차는 한 줄이다 */
  async #noteCloseReport(session: Session): Promise<void> {
    const eventId = session.shift?.eventId ?? session.eventId;
    const roleEndsAtMs = roleEndsAtMsOf(session);
    if (eventId === undefined || roleEndsAtMs === undefined) return;
    await session.store.editCloseReports((reports) => [...reports.filter((r) => r.eventId !== eventId), { eventId, roleEndsAtMs }]);
  }

  /** 회차가 끝난 뒤 DeviceSync가 저장한 목록을 지우게 적는다(docs/frontend.md §3.8). 값이 그대로면 다시 쓰지 않는다 */
  async #notePackageExpiry(session: Session): Promise<void> {
    const eventId = session.state?.eventId;
    const roleEndsAtMs = roleEndsAtMsOf(session);
    if (eventId === undefined || roleEndsAtMs === undefined) return;
    const atMs = roleEndsAtMs - ROLE_AFTER_EVENT_MS + PACKAGE_KEEP_MS;
    if (session.packageExpiresAtMs === atMs) return;
    await session.store.setMeta({ packageExpiry: { eventId, atMs } });
    session.packageExpiresAtMs = atMs;
  }

  /** [지금 동기화]·연결 복귀·화면 복귀: 큐를 바로 올리고 변경분을 받는다 */
  async syncNow(): Promise<void> {
    await this.flushNow();
    await this.syncChanges();
  }

  async flushNow(): Promise<void> {
    await this.#session?.uploader?.flushNow().catch(() => undefined);
  }

  /** 60초 변경분. 도는 것이 있으면 끝난 뒤에 한 번 더 돈다(전체 목록을 겹쳐 받아 한도를 쓰지 않게) */
  syncChanges(): Promise<void> {
    const session = this.#session;
    if (!session?.uploader) return Promise.resolve();
    if (session.nextSync) return session.nextSync;
    session.nextSync = (session.syncing ?? Promise.resolve()).then(() => {
      session.nextSync = undefined;
      session.syncing = this.#syncOnce(session);
      return session.syncing;
    });
    return session.nextSync;
  }

  /** 던지지 않는다. 연결 없이 시작했으면 근무 준비부터 다시 한다 */
  async #syncOnce(session: Session): Promise<void> {
    if (!this.#alive(session)) return;
    try {
      if (!session.shift) await this.#prepare(session, undefined);
      else if (!(session.needsResync && (await this.#refetchPackage(session)))) await this.#pullChanges(session);
      session.reachable = true;
      await this.#refreshFlags(session);
    } catch (error) {
      this.#onSyncError(session, error);
    }
    if (this.#alive(session)) this.#publish();
  }

  #onSyncError(session: Session, error: unknown): void {
    if (!this.#alive(session)) return;
    session.reachable = error instanceof ScannerApiError;
    if (!(error instanceof ScannerApiError)) return;
    if (reloginRequired(error.status, error.type) || error.type === 'device-unregistered') void this.#expire(session, { deviceRevoked: error.type === 'device-revoked' });
    else if (!session.shift) this.#leaveOrBlock(session, error, session.state);
  }

  /** 전체 목록과 그 뒤의 배치를 다시 받는다. 목록이 한도·일시 오류면 거짓이고, 변경분을 이어 받으며 다음 동기화에 다시 해 본다 */
  async #refetchPackage(session: Session): Promise<boolean> {
    const current = session.state;
    if (!current) return false;
    const pkg = await session.api.package(current.eventId).catch((error: unknown) => {
      if (error instanceof ScannerApiError && !reloginRequired(error.status, error.type)) return undefined;
      throw error;
    });
    if (!pkg) return false;
    this.#measure(session, pkg.serverTime);
    const settled = await this.#shiftAfterPackage(session);
    session.minAppVersion = pkg.minAppVersion;
    // 받는 동안 끝난 통과가 든 지금 상태에서 잇는다
    const latest = session.state ?? current;
    session.state = packageStateOf(pkg, session.placement ?? latest.placement, latest.entries);
    session.needsResync = !settled;
    session.uploader?.packageRefreshed();
    session.lastChangesAtMs = Date.now();
    await Promise.all([this.#saveState(session), this.#saveMeta(session)]);
    return true;
  }

  /** 변경분을 끝 쪽까지 받는다. 쪽마다 메모리에 바로 반영하고, 기기에는 모아서 한 번 저장한다 */
  async #pullChanges(session: Session): Promise<void> {
    const current = session.state;
    if (!current) return;
    const deviceId = session.shift?.device.deviceId ?? '';
    const fetchPage = async (after: number): Promise<ScannerChangesResponse> => {
      const page = await session.api.changes(current.eventId, after);
      if (!this.#alive(session)) return { ...page, hasMore: false };
      if (sessionTerminatedOf(page, deviceId)) return page;
      session.staleDevices = page.staleDevices ?? [];
      const latest = session.state;
      if (latest && page.lastSeq > latest.lastSeq) {
        session.state = applyChangePage(latest, page, deviceId);
        session.placement = session.state.placement;
        session.unsaved = true;
      }
      if (session.state?.resyncRequired) session.needsResync = true;
      session.lastChangesAtMs = Date.now();
      return page;
    };
    const nowMs = Date.now();
    let terminated: { reason?: string } | undefined;
    try {
      const snapshot = { eventId: current.eventId, lastSeq: current.lastSeq, syncedAtMs: nowMs };
      ({ terminated } = await syncChangePages({ snapshot, after: current.lastSeq, deviceId, nowMs, fetchPage }));
    } finally {
      // 도중에 끊겨도 받은 쪽까지는 남긴다
      if (session.unsaved) await this.#saveState(session);
    }
    if (terminated) await this.#expire(session, { deviceRevoked: terminated.reason === 'DEVICE_REVOKED' });
  }

  /** 이상 표시를 다시 받는다(책임자만). 실패하면 앞의 목록을 남긴다 */
  async refreshFlags(): Promise<void> {
    if (!this.#session) return;
    await this.#refreshFlags(this.#session);
    this.#publish();
  }

  async #refreshFlags(session: Session): Promise<void> {
    const eventId = session.state?.eventId;
    if (eventId === undefined || !this.#alive(session) || !isLeadStaff(staffOf(session))) return;
    const no = ++session.flagsNo;
    const flags = await session.api.flags(eventId).catch(() => undefined);
    if (flags && no === session.flagsNo) session.flags = flags;
  }

  #measure(session: Session, serverTime: string): void {
    session.clockOffsetMs = serverClockOffsetMs(serverTime, Date.now());
  }

  /** 시계 오차와 세션 ID는 토큰을 지운 뒤에도 쓴다. 세션 ID를 모르면 옛 값을 덮지 않는다 */
  async #saveMeta(session: Session): Promise<void> {
    if (!this.#alive(session)) return;
    const { clockOffsetMs, scannerSessionId } = session;
    await session.store.setMeta({ ...(clockOffsetMs !== undefined ? { clockOffsetMs } : {}), ...(scannerSessionId !== undefined ? { scannerSessionId } : {}) }).catch(() => undefined);
  }

  #inOrder<T>(session: Session, run: () => Promise<T>): Promise<T> {
    const next = session.chain.then(run, run);
    session.chain = next.catch(() => undefined);
    return next;
  }

  /** 메모리의 목록을 기기에 저장한다. 판정은 이것을 기다리지 않는다. 실패하면 다음 동기화가 다시 저장한다 */
  async #saveState(session: Session): Promise<void> {
    if (!session.state || !this.#alive(session)) return;
    session.unsaved = false;
    await session.store.save(session.state).catch(() => {
      session.unsaved = true;
    });
    await this.#notePackageExpiry(session).catch(() => undefined);
  }

  // ---- 판정 ----

  /**
   * 카메라가 readAtMs에 읽은 QR 한 번. 준비가 안 됐으면 아무것도 하지 않고, 같은 QR은 3초 안에 버린다.
   * 판정하는 동안 읽은 글자는 줄에 세우지 않는다(판정이 늦을 때 쌓인 스캔이 뒤늦게 '이미 입장'으로 나오지 않게)
   */
  async scan(raw: string, readAtMs: number, judge: (i: JudgeInput) => Promise<JudgeOutcome>): Promise<void> {
    const session = this.#session;
    const nowMs = Date.now();
    if (!session || session.judging || session.isSameQr(raw, nowMs)) return;
    session.judging = true;
    const startedMs = performance.now();
    try {
      await this.#inOrder(session, () => this.#judge(session, { raw, readAtMs, nowMs, startedMs, judge }));
    } finally {
      session.judging = false;
    }
  }

  async #judge(session: Session, i: { raw: string; readAtMs: number; nowMs: number; startedMs: number; judge: (i: JudgeInput) => Promise<JudgeOutcome> }): Promise<void> {
    const deps = this.#recordDeps(session, i.nowMs);
    if (!deps) return;
    const mode = session.verify.take(i.readAtMs);
    const { outcome, recorded } = await runScan({ ...deps, raw: i.raw, mode, judge: i.judge });
    if (!this.#alive(session)) return;
    judgeRum.add(performance.now() - i.startedMs);
    // 판정하지 못한 스캔은 확인 스캔의 '한 번'을 쓰지 않는다. 그대로 풀면 다시 찍은 것이 입장으로 남는다
    if (outcome.result === 'RETRY') session.verify.restore();
    this.#showVerdict(session, { outcome, mode, atMs: Date.now() });
    if (recorded) await this.#recorded(session);
  }

  /** 예외 통과(현장 책임자만). 기록하지 못했으면 거짓이고 통과로 보이지 않는다 */
  async override(input: OverrideInput): Promise<boolean> {
    const session = this.#session;
    if (!session || !isLeadStaff(staffOf(session))) return false;
    return this.#inOrder(session, async () => {
      const deps = this.#recordDeps(session, Date.now());
      if (!deps) return false;
      const done = await runOverride({ ...deps, ...input });
      if (!done.recorded || !this.#alive(session)) return done.recorded;
      this.#showVerdict(session, { outcome: done.outcome, mode: 'OVERRIDE', atMs: Date.now() });
      await this.#recorded(session);
      return true;
    });
  }

  /** 판정할 준비가 됐으면 기록에 드는 것을 준다 */
  #recordDeps(session: Session, nowMs: number) {
    const { state, store, queue, clockOffsetMs } = session;
    if (!this.#alive(session) || !isReady(session) || !state || clockOffsetMs === undefined) return undefined;
    const entryStore = {
      nextDeviceSeq: () => store.nextDeviceSeq(),
      // 통과는 큐에 남았으므로 화면을 바로 보인다. 입장 상태는 메모리에 먼저 두어 다음 판정이 보고, 기기 저장은 기다리지 않는다
      saveEntry: async (eventId: string, ticketId: string, entry: EntryState) => {
        // 판정하는 사이 받은 변경분을 덮지 않게 지금 상태에 이 한 줄만 더한다
        if (session.state?.eventId === eventId) session.state = withLocalEntry(session.state, ticketId, entry);
        store.saveEntry(eventId, ticketId, entry).catch(() => {
          session.unsaved = true;
        });
      },
    };
    return { state, store: entryStore, queue, nowMs, clockOffsetMs, scannerSessionId: session.scannerSessionId ?? '' };
  }

  async #recorded(session: Session): Promise<void> {
    session.upload = { ...session.upload, pending: await session.queue.count().catch(() => session.upload.pending + 1) };
    this.#publish();
    void session.uploader?.queued().catch(() => undefined);
  }

  #showVerdict(session: Session, verdict: LiveVerdict): void {
    // 다시 찍기는 판정이 아니다
    if (verdict.outcome.result !== 'RETRY') session.recent = [verdict, ...session.recent].slice(0, RECENT_MAX);
    clearTimeout(this.#verdictTimer);
    this.#set({ verdict });
    this.#verdictTimer = setTimeout(() => this.#set({ verdict: undefined }), RESULT_HOLD_MS);
  }

  /** 확인 스캔을 켠다(현장 책임자만). 다음 한 번이나 60초까지다 */
  armVerify(): void {
    const session = this.#session;
    if (!session || !isLeadStaff(staffOf(session))) return;
    session.verify.arm(Date.now());
    clearTimeout(this.#verifyTimer);
    this.#verifyTimer = setTimeout(() => this.#publish(), VERIFY_WINDOW_MS);
    this.#publish();
  }

  cancelVerify(): void {
    this.#session?.verify.cancel();
    this.#publish();
  }

  /** 근무 준비에서만 대기 중인 새 판을 적용한다. 새 판을 실제로 실행하려면 새 문서를 받아야 하고, 그 문서가 목록을 다시 받는다 */
  applyUpdate(): boolean {
    const registration = getServiceWorkerRegistration();
    if (!registration) return false;
    return applyWaitingUpdate({
      registration,
      phase: 'prep',
      onApplied: () => {
        if (packageRefetchAfterUpdate({ applied: true })) location.reload();
      },
    });
  }

  /** 준비 점검의 '예비 기기'·'부스 회선' */
  setChecks(checks: ManualChecks): void {
    if (!this.#session) return;
    this.#checks = { eventId: this.#session.eventId, checks };
    this.#publish();
  }

  // ---- 화면에 내보내기 ----

  #set(patch: Partial<LiveView>): void {
    this.#view = { ...this.#view, ...patch };
    this.#publish();
  }

  #publish(): void {
    const session = this.#session;
    if (session) {
      const checks = this.#checks?.eventId === session.eventId ? this.#checks?.checks : undefined;
      this.#view = { ...this.#view, ...sessionView(session, this.#view.blocked), checks: checks ?? NO_CHECKS };
    }
    this.#notify();
  }

  #notify(): void {
    for (const fn of this.#listeners) fn();
  }
}

async function registerBackgroundSync(tag: string): Promise<void> {
  const registration = await navigator.serviceWorker?.ready;
  const sync = (registration as unknown as { sync?: { register(tag: string): Promise<void> } } | undefined)?.sync;
  if (!sync) throw new Error('Background Sync를 쓸 수 없다');
  await sync.register(tag);
}

function placementOf(shift: ScannerShiftResponse): Placement {
  const { gateZone, mode, version } = shift.placement;
  return { gateZone, mode, version: version ?? 0 };
}

/** 지금 역할은 근무 준비 응답이, 이름은 승인 때의 세션이 안다. 둘 다 없으면 모르는 것이다 */
function staffOf(session: Session): ScannerStaff | undefined {
  const { shift, storedStaff } = session;
  if (!shift) return storedStaff;
  const { validFrom, validUntil } = shift.assignment;
  return { ...(storedStaff?.nickname ? { nickname: storedStaff.nickname } : {}), role: shift.role, proxy: shift.proxy, eventId: shift.eventId, validFrom, validUntil };
}

function roleEndsAtMsOf(session: Session): number | undefined {
  const endsAtMs = Date.parse(session.shift?.eventWindows?.endsAt ?? '');
  if (Number.isFinite(endsAtMs)) return endsAtMs + ROLE_AFTER_EVENT_MS;
  const validUntilMs = Date.parse(staffOf(session)?.validUntil ?? '');
  return Number.isFinite(validUntilMs) ? validUntilMs : undefined;
}

/** 입장 중(SCR-034)에는 옛 앱 판을 거부하지 않는다. 판이 낮으면 근무 준비의 [스캔 시작]만 막는다 */
function isReady(session: Session): boolean {
  return session.uploader !== undefined && session.state !== undefined && session.clockOffsetMs !== undefined && session.state.placement.gateZone !== '';
}

function sessionView(session: Session, blocked: LiveBlocked | undefined): Partial<LiveView> {
  const { shift, state, minAppVersion, upload } = session;
  const ready = isReady(session);
  const updateRequired = !appVersionGate({ appVersion: APP_VERSION, ...(minAppVersion !== undefined ? { minAppVersion } : {}) }).allowed;
  return {
    staff: staffOf(session),
    setupState: blocked?.setupState ?? setupStateOf({ shift, ready, updateRequired }),
    shift,
    state,
    placement: state?.placement,
    clockOffsetMs: session.clockOffsetMs,
    reachable: session.reachable,
    queue: upload.pending,
    uploadFailed: upload.failed,
    lastUploadAtMs: upload.lastUploadAtMs,
    uploadStopped: upload.stopped,
    lastChangesAtMs: session.lastChangesAtMs,
    needsResync: session.needsResync,
    ready,
    recent: session.recent,
    verifying: session.verify.active(Date.now()),
    flags: session.flags,
    staleDevices: session.staleDevices,
    minAppVersion,
    updateRequired,
  };
}

function setupStateOf(i: { shift: ScannerShiftResponse | undefined; ready: boolean; updateRequired: boolean }): LiveView['setupState'] {
  if (i.shift && (i.shift.device.status !== 'ACTIVE' || !i.shift.device.enrolled)) return '미등록·폐기 기기';
  if (i.updateRequired) return '앱 판이 낮음';
  return i.ready ? '준비 완료' : '준비 중';
}

export const liveRuntime = new LiveRuntime();
