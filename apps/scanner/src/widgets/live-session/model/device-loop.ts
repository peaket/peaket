// 앱이 떠 있는 동안 로그인과 상관없이 도는 고리: 남은 기록 올리기·로그아웃 알리기·마감 보고(DeviceSync)와 판정 시간 지표 보내기.
// 60초마다, 그리고 연결이나 화면이 돌아오면 돈다. 로그인 화면은 여기서 남은 기록 수를 읽는다.
import { SCANNER_API_ORIGIN } from '../../../shared/api/config';
import { ScannerApi } from '../../../shared/api/client';
import { loadDeviceKey } from '../../../shared/api/key-store';
import { openPackageStore, type PackageStore } from '../../../entities/event-package';
import { openScanQueue, type ScanQueue } from '../../../entities/scan-record';
import { DeviceSync, withUploadLock } from '../../../features/scan-sync';
import { judgeRum } from '../../../shared/telemetry/judge-rum';
import { liveRuntime } from './live-runtime';

const TICK_MS = 60_000;

class DeviceLoop {
  readonly #listeners = new Set<() => void>();
  #pending = 0;
  #started = false;
  #opened: Promise<{ queue: ScanQueue; sync: DeviceSync }> | undefined;

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  /** 올리지 못한 기록 수 */
  snapshot = (): number => this.#pending;

  start(): void {
    if (this.#started) return;
    this.#started = true;
    setInterval(() => void this.tick(), TICK_MS);
    window.addEventListener('online', () => void this.tick());
    liveRuntime.onSignedOut = () => void this.tick();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.tick();
    });
    void this.tick();
  }

  /** 한 바퀴. 기기 저장소를 열지 못하면 다음 바퀴에 다시 해 본다 */
  async tick(): Promise<void> {
    void judgeRum.flush();
    try {
      const { queue, sync } = await (this.#opened ??= openDevice());
      if (navigator.onLine) await sync.tick();
      this.#publish(await queue.count());
    } catch {
      this.#opened = undefined;
    }
  }

  #publish(pending: number): void {
    if (pending === this.#pending) return;
    this.#pending = pending;
    for (const fn of this.#listeners) fn();
  }
}

async function openDevice(): Promise<{ queue: ScanQueue; sync: DeviceSync }> {
  const [store, queue] = await Promise.all([openPackageStore(), openScanQueue()]);
  const sync = new DeviceSync({
    store,
    queue,
    port: { upload: async (batch) => (await deviceApi(store)).uploadScans(batch as Record<string, unknown>[]) },
    queueReport: async (eventId, pendingUploads) => (await deviceApi(store)).queueReport(eventId, pendingUploads),
    endSession: async (sessionId) => (await deviceApi(store)).endSession(sessionId),
    active: () => liveRuntime.active(),
    now: () => Date.now(),
    exclusive: withUploadLock,
  });
  return { queue, sync };
}

/** 토큰 없이 기기 증명만 보내는 API. 재등록하면 키가 바뀌므로 부를 때마다 읽는다 */
async function deviceApi(store: PackageStore): Promise<ScannerApi> {
  const key = await loadDeviceKey();
  if (!key) throw new Error('등록하지 않은 기기다');
  const { clockOffsetMs = 0 } = await store.meta();
  return new ScannerApi({ origin: SCANNER_API_ORIGIN, key, now: () => Date.now() + clockOffsetMs });
}

export const deviceLoop = new DeviceLoop();
