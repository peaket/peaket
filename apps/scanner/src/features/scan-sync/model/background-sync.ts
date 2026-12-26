// 일회성 Background Sync 예비 등록과 서비스 워커 업로드(offline-gate §6.5·O-T11·O-T37 ⑧).
// 서비스 워커에는 스태프 토큰이 없으므로 같은 기기 키로 DPoP 증명만 만든다.
import { ScannerApi } from '../../../shared/api/client.ts';
import type { DpopKey } from '../../../shared/api/dpop.ts';
import type { ScanQueue } from '../../../entities/scan-record/index.ts';
import { bodyOf, refusedOnlyThisGroup, splitUploadGroups } from './upload-groups.ts';
import type { UploadPort } from './uploader.ts';

export const BACKGROUND_SYNC_TAG = 'peaket-scanner-scans';

export interface BackgroundSyncState {
  pending: number;
  failed: boolean;
  stopped?: 'device-revoked' | 'device-unregistered';
}

export function shouldRegisterBackgroundSync(i: BackgroundSyncState & { hasRegistration: boolean }): boolean {
  if (!i.hasRegistration) return false;
  if (i.stopped) return false;
  return i.failed && i.pending > 0;
}

/** 같은 실패에 거듭 등록하지 않고, 성공/비실패 상태에서 표시를 푼다 */
export class BackgroundSyncGuard {
  readonly #register: (tag: string) => Promise<void>;
  #registered = false;

  constructor(o: { register(tag: string): Promise<void> }) {
    this.#register = o.register;
  }

  async onFailure(i: BackgroundSyncState): Promise<boolean> {
    if (i.stopped || !i.failed || i.pending <= 0) {
      this.#registered = false;
      return false;
    }
    if (this.#registered) return false;
    try {
      await this.#register(BACKGROUND_SYNC_TAG);
      this.#registered = true;
      return true;
    } catch {
      this.#registered = false;
      return false;
    }
  }

  reset(): void {
    this.#registered = false;
  }
}

function stoppedOf(error: unknown): 'device-revoked' | 'device-unregistered' | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const e = error as { status?: unknown; type?: unknown };
  if (e.status !== 403) return undefined;
  return e.type === 'device-revoked' || e.type === 'device-unregistered' ? e.type : undefined;
}

const BATCH = 500;

/**
 * 큐의 기록을 회차마다 나눠 500건까지씩 토큰 없이 올린다. acceptedIds에 든 기록만 지우고, 받지 않은 기록은 남긴다.
 * 한 묶음만 거절되면 건너뛰고, 다음 묶음도 실패할 까닭이면 멈춘다. 남은 기록은 다음 기회(화면 복귀·online·다음 sync)에 다시 올린다.
 */
export async function runBackgroundUpload(i: {
  queue: ScanQueue;
  port: UploadPort;
  maxBatches?: number;
  nowMs?: number;
}): Promise<{ sent: number; accepted: number; remaining: number; resyncRequired: boolean; stopped?: 'device-revoked' | 'device-unregistered' }> {
  const maxBatches = i.maxBatches ?? 10;
  const nowMs = i.nowMs ?? Date.now();
  let sent = 0;
  let accepted = 0;
  let resyncRequired = false;
  let stopped: 'device-revoked' | 'device-unregistered' | undefined;
  let uploads = 0;
  /** 이번에 거절돼 남긴 기록. 같은 바퀴에서 다시 보내지 않는다 */
  const skipped = new Set<string>();
  rounds: while (uploads < maxBatches) {
    const due = await i.queue.due(nowMs, BATCH + skipped.size);
    const records = due.filter((r) => !skipped.has(r.id)).slice(0, BATCH);
    if (records.length === 0) break;
    for (const group of splitUploadGroups(records)) {
      if (uploads >= maxBatches) break rounds;
      uploads += 1;
      let result: { acceptedIds: string[]; resyncRequired: boolean };
      try {
        result = await i.port.upload(
          group.records.map((r) => bodyOf(r) ?? { id: r.id, eventId: r.eventId }),
          { withToken: false },
        );
      } catch (error) {
        if (refusedOnlyThisGroup(error)) {
          for (const r of group.records) skipped.add(r.id);
          continue;
        }
        stopped = stoppedOf(error);
        break rounds;
      }
      sent += group.records.length;
      resyncRequired = resyncRequired || result.resyncRequired === true;
      const taken = new Set(result.acceptedIds);
      for (const record of group.records) {
        if (!taken.has(record.id)) {
          skipped.add(record.id);
          continue;
        }
        await i.queue.ack(record.id);
        accepted += 1;
      }
    }
  }
  return {
    sent,
    accepted,
    remaining: await i.queue.count(),
    resyncRequired,
    ...(stopped ? { stopped } : {}),
  };
}

/** 서비스 워커 업로더. key가 없으면 loadKey로 화면과 같은 저장소의 기기 키를 읽는다 */
export function createServiceWorkerUploader(i: {
  queue: ScanQueue;
  origin: string;
  key?: unknown;
  loadKey?: () => Promise<unknown>;
  loadClockOffsetMs?: () => Promise<number | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
}): UploadPort {
  let keyPromise: Promise<DpopKey | undefined> | undefined;
  let offsetPromise: Promise<number | undefined> | undefined;
  const load = async (): Promise<DpopKey | undefined> => {
    if (i.key) return i.key as DpopKey;
    if (!i.loadKey) return undefined;
    return (await i.loadKey()) as DpopKey | undefined;
  };
  return {
    async upload(batch, _o) {
      keyPromise ??= load();
      offsetPromise ??= Promise.resolve(i.loadClockOffsetMs?.() ?? undefined).catch(() => undefined);
      const [key, offset] = await Promise.all([keyPromise, offsetPromise]);
      if (!key) throw new Error('기기 키가 없어 서비스 워커가 업로드할 수 없다');
      const baseNow = i.now ?? Date.now;
      const api = new ScannerApi({
        origin: i.origin,
        key,
        ...(i.fetch ? { fetch: i.fetch } : {}),
        now: () => baseNow() + (offset ?? 0),
      });
      const result = await api.uploadScans(batch as Record<string, unknown>[]);
      return { acceptedIds: result.acceptedIds, resyncRequired: result.resyncRequired };
    },
  };
}
