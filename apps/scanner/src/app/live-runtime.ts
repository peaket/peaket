// 스캐너 실제 연결 고리(offline-gate §6.2~§6.5, ADR-0521). 한 문서에서 한 번만 뜨고, 화면들이 이 값(LiveView)을 함께 본다.
// React를 모르므로 훅이 구독한다. 규칙은 순수 모듈이 갖고 여기서는 잇기만 한다.
// - 근무 준비: shift → package → shift(배치 판). 실패의 갈래는 start-outcome.ts가 정한다.
// - 목록: `peaket-scanner`에 저장하고 60초마다 변경분을 반영한다. 읽지 못한 키가 있거나 서버가 알리면 다음 동기화에 전체 목록.
// - 판정·예외 통과: 큐에 쓴 뒤 결과를 보이고 uploader가 올린다. 로그인하지 않은 동안의 올리기·마감 보고는 device-loop.ts다.
import { SCANNER_API_ORIGIN } from '../api/config';
import { ScannerApi, ScannerApiError, type GateFlagView, type ScannerShiftResponse, type ScannerStaleDevice } from '../api/client';
import type { DpopKey } from '../api/dpop';
import { clearStaffToken, ensureDeviceKey, readStaffSession, sessionExpired } from '../api/key-store';
import { reloginRequired, serverClockOffsetMs, sessionTerminatedOf, syncChangePages } from '../api/live';
import { isLeadStaff, type ScannerStaff } from '../api/staff';
import type { JudgeOutcome } from '../judge/judge';
import { runOverride, type OverrideInput } from '../judge/override';
import { createSameQrFilter, eventIdOf, runScan, scannerSessionIdOf, type JudgeInput } from '../judge/scan-flow';
import { VERIFY_WINDOW_MS, VerifyMode } from '../judge/verify-mode';
import { applyChangePage, packageStateOf, type PackageState, type Placement } from '../storage/package-state';
import { openPackageStore, type PackageStore } from '../storage/package-store';
import { openScanQueue, type ScanQueue } from '../storage/scan-queue';
import { parseServiceWorkerWorkerMessage, type ScannerSwWorkerMessage } from '../sw/protocol';
import { applyWaitingUpdate, getServiceWorkerRegistration } from '../sw/register';
import { appVersionGate, packageRefetchAfterUpdate } from '../sw/update-gate';
import { BackgroundSyncGuard } from '../sync/background-sync';
import { withUploadLock } from '../sync/upload-lock';
import { logoutAfterFlush, ScanUploader, type UploadState } from '../sync/uploader';
import { judgeRum } from '../telemetry/judge-rum';
import { APP_VERSION } from './app-version';
import { idleView, NO_CHECKS, type LiveBlocked, type LiveVerdict, type LiveView, type ManualChecks } from './live-view';
import { QueueReporter } from './queue-reporter';
import { navigate } from './router';
import { RESULT_HOLD_MS } from './scan-live-state';
import { sessionEndOf, type SessionEnd } from './session-end';
import { startOutcomeOf, type StartBlocked } from './start-outcome';
import { createWakeLock, type WakeLock } from './wake-lock';

const LOGIN_PATH = '/login?live=1';
const CHANGES_INTERVAL_MS = 60_000;
/** 앞 동기화를 기다리는 한도. 끊긴 연결에 매달린 요청이 다음 동기화를 막지 않게 한다 */
const SYNC_WAIT_MS = 10_000;
/** 화면에 두는 최근 판정 수 [가정] */
const RECENT_MAX = 10;
/** 역할 유효 끝 = 공연 종료 + 2시간(offline-gate §7.3) */
const ROLE_AFTER_EVENT_MS = 2 * 3_600_000;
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
  /** 상태 적용(스캔·변경분·전체 목록)을 한 줄로 세운다. 서로의 입장 상태·번호를 덮지 않게 한다 */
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

  /** 현장 관리(SCR-052)가 부를 API와 회차. 로그인 전이면 undefined */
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
    if (!saved || sessionExpired(saved, Date.now())) {
      await clearStaffToken().catch(() => undefined);
      if (!launched()) return;
      const ended = saved ? sessionEndOf({ deviceRevoked: false, validUntil: saved.staff?.validUntil, serverNowMs: Date.now() }) : undefined;
      this.#toLogin(ended, { replace: true });
      return;
    }
    if (!launched()) return;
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
      chain: Promise.resolve(),
    };
    this.#session = session;
    // 앞 회차의 목록·입장 상태는 쓰지 않는다. 남은 큐 기록은 그대로 두고 올린다
    const stored = storedPackage !== undefined && storedPackage.eventId === session.eventId ? storedPackage : undefined;
    try {
      await this.#prepare(session, stored);
    } catch (error) {
      if (!this.#alive(session)) return;
      if (this.#leaveOrBlock(session, error, stored)) return;
      if (!stored || session.clockOffsetMs === undefined || stored.placement.gateZone === '') {
        this.#block({ kind: 'blocked', setupState: '준비 중' });
        return;
      }
      session.state = stored;
      session.needsResync = stored.resyncRequired;
      session.lastChangesAtMs = Date.parse(stored.versionVector.issuedAt) - session.clockOffsetMs;
    }
    if (this.#alive(session)) this.#run(session);
  }

  /** 근무 준비 한 번. 서버에 닿지 못하거나 거절되면 던진다 */
  async #prepare(session: Session, stored: PackageState | undefined): Promise<void> {
    const first = await session.api.shift();
    session.shift = first;
    this.#measure(session, first.serverTime);
    const pkg = await session.api.package(first.eventId);
    this.#measure(session, pkg.serverTime);
    // 목록 뒤 근무 준비를 한 번 더 받아 그 배치(판)를 쓴다(offline-gate §6.3)
    const second = await session.api.shift().catch(() => undefined);
    if (second) this.#measure(session, second.serverTime);
    const shift = second ?? first;
    session.shift = shift;
    session.minAppVersion = pkg.minAppVersion;
    await this.#applyState(session, (current) => {
      const local = current ?? stored;
      return packageStateOf(pkg, placementOf(shift), local?.eventId === pkg.eventId ? local.entries : undefined);
    });
    session.lastChangesAtMs = Date.now();
    session.reachable = true;
    session.needsResync = false;
    await this.#saveMeta(session);
    await this.#refreshFlags(session);
  }

  #run(session: Session): void {
    session.uploader = this.#uploaderOf(session);
    session.queueReporter = new QueueReporter({
      api: { queueReport: (eventId, pendingUploads) => session.api.queueReport(eventId, pendingUploads) },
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
        await clearStaffToken().catch(() => undefined);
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

  /** 저장한 토큰을 지우고 세션을 끝낸다 */
  async #expire(session: Session, why: { deviceRevoked: boolean }): Promise<void> {
    await clearStaffToken().catch(() => undefined);
    this.#endSession(session, why);
  }

  #endSession(session: Session, { deviceRevoked }: { deviceRevoked: boolean }): void {
    if (!this.#alive(session)) return;
    this.#toLogin(sessionEndOf({ deviceRevoked, validUntil: staffOf(session)?.validUntil, serverNowMs: Date.now() + (session.clockOffsetMs ?? 0) }));
  }

  /** 세션 값을 모두 버리고 로그인 화면으로 간다. 기기 키·저장소·남은 큐는 그대로 둔다 */
  #toLogin(ended: SessionEnd | undefined, options?: { replace: boolean }): void {
    this.#dropSession();
    this.#checks = undefined;
    this.#wakeLock?.stop();
    this.#launchNo += 1;
    this.#view = idleView({ wakeLock: this.#view.wakeLock, ...(ended ? { ended } : {}) });
    this.#notify();
    navigate(LOGIN_PATH, options);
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
    const clearToken = () => clearStaffToken().catch(() => undefined);
    if (session?.uploader) await logoutAfterFlush({ uploader: session.uploader, online: navigator.onLine, queue: session.queue, clearToken, now: () => Date.now() });
    else await clearToken();
    // 올리는 사이 서버가 세션을 끝냈으면 그 길이 이미 로그인 화면으로 갔다
    if (this.#session === session) this.#toLogin(undefined);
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
    const previous = session.syncing ? Promise.race([session.syncing, new Promise<void>((done) => setTimeout(done, SYNC_WAIT_MS))]) : Promise.resolve();
    session.nextSync = previous.then(() => {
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

  /** 전체 목록을 다시 받는다. 한도·일시 오류면 거짓이고, 변경분을 이어 받으며 다음 동기화에 다시 해 본다 */
  async #refetchPackage(session: Session): Promise<boolean> {
    const current = session.state;
    if (!current) return false;
    try {
      const pkg = await session.api.package(current.eventId);
      this.#measure(session, pkg.serverTime);
      session.minAppVersion = pkg.minAppVersion;
      await this.#applyState(session, (latest) => packageStateOf(pkg, (latest ?? current).placement, (latest ?? current).entries));
      session.needsResync = false;
      session.lastChangesAtMs = Date.now();
      await this.#saveMeta(session);
      return true;
    } catch (error) {
      if (error instanceof ScannerApiError && !reloginRequired(error.status, error.type)) return false;
      throw error;
    }
  }

  /** 변경분을 끝 쪽까지 받아 쪽마다 반영한다 */
  async #pullChanges(session: Session): Promise<void> {
    const current = session.state;
    if (!current) return;
    const deviceId = session.shift?.device.deviceId ?? '';
    const { terminated } = await syncChangePages({
      snapshot: { eventId: current.eventId, lastSeq: current.lastSeq, syncedAtMs: Date.now() },
      after: current.lastSeq,
      deviceId,
      nowMs: Date.now(),
      fetchPage: async (after) => {
        const page = await session.api.changes(current.eventId, after);
        if (!this.#alive(session)) return { ...page, hasMore: false };
        if (sessionTerminatedOf(page, deviceId)) return page;
        session.staleDevices = page.staleDevices ?? [];
        await this.#applyState(session, (latest) => (latest && page.lastSeq > latest.lastSeq ? applyChangePage(latest, page, deviceId) : undefined));
        if (session.state?.resyncRequired) session.needsResync = true;
        session.lastChangesAtMs = Date.now();
        return page;
      },
    });
    // 서버가 끝낸 까닭은 기기 폐기뿐이다(offline-gate §6.3 SESSION_TERMINATED)
    if (terminated) await this.#expire(session, { deviceRevoked: true });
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
    session.flags = await session.api.flags(eventId).catch(() => session.flags);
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

  /** 지금 상태에 바꿈을 적용하고 저장한다. 기다리는 동안 끝난 스캔을 덮지 않는다. 저장이 실패하면 메모리에 두고 다음 저장 때 함께 쓴다 */
  #applyState(session: Session, change: (latest: PackageState | undefined) => PackageState | undefined): Promise<void> {
    return this.#inOrder(session, async () => {
      if (!this.#alive(session)) return;
      const next = change(session.state);
      if (!next) return;
      session.state = next;
      await session.store.save(next).catch(() => undefined);
    });
  }

  // ---- 판정 ----

  /** 카메라가 읽은 QR 한 번. 준비가 안 됐으면 아무것도 하지 않고, 같은 QR은 3초 안에 버린다 */
  async scan(raw: string, judge: (i: JudgeInput) => Promise<JudgeOutcome>): Promise<void> {
    const session = this.#session;
    const nowMs = Date.now();
    if (!session || session.isSameQr(raw, nowMs)) return;
    const startedMs = performance.now();
    await this.#inOrder(session, async () => {
      const deps = this.#recordDeps(session, nowMs);
      if (!deps) return;
      const mode = session.verify.take(nowMs);
      const { outcome, state, recorded } = await runScan({ ...deps, raw, mode, judge });
      if (!this.#alive(session)) return;
      judgeRum.add(performance.now() - startedMs);
      // 판정하지 못한 스캔은 확인 스캔의 '한 번'을 쓰지 않는다. 그대로 풀면 다시 찍은 것이 입장으로 남는다
      if (mode === 'VERIFY' && outcome.result === 'RETRY') session.verify.arm(nowMs);
      session.state = state;
      this.#showVerdict(session, { outcome, mode, atMs: Date.now() });
      if (recorded) await this.#recorded(session);
    });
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
      session.state = done.state;
      this.#showVerdict(session, { outcome: done.outcome, mode: 'OVERRIDE', atMs: Date.now() });
      await this.#recorded(session);
      return true;
    });
  }

  /** 판정할 준비가 됐으면 기록에 드는 것을 준다 */
  #recordDeps(session: Session, nowMs: number) {
    const { state, store, queue, clockOffsetMs } = session;
    if (!this.#alive(session) || !isReady(session) || !state || clockOffsetMs === undefined) return undefined;
    return { state, store, queue, nowMs, clockOffsetMs, scannerSessionId: session.scannerSessionId ?? '' };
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
