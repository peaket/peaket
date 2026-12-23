// 로그인 없이 도는 기기 동기화(offline-gate §6.5 '로그인 없이 올리기'·§7.3 '큐 비움 보고', ADR-0521 결정 5).
// - 로그인한 실행 고리가 돌지 않으면 남은 기록을 기기 인증만으로 올린다.
// - 준비 보고를 한 회차의 역할 유효 끝이 지나고 그 회차의 남은 기록이 없으면 큐 비움을 한 번 보고한다. 이것은 로그인과 상관없다.
import type { CloseReport, PackageStore } from '../storage/package-store.ts';
import type { ScanQueue } from '../storage/scan-queue.ts';
import { runBackgroundUpload } from './background-sync.ts';
import type { UploadPort } from './uploader.ts';

/** 끝난 지 이만큼 [가정] 지난 보고는 버린다. 서버는 24시간 뒤에 마감한다 */
const REPORT_EXPIRES_MS = 48 * 3_600_000;

export interface DeviceSyncDeps {
  store: PackageStore;
  queue: ScanQueue;
  /** 늘 토큰 없이 부른다 */
  port: UploadPort;
  queueReport(eventId: string, pendingUploads: number): Promise<void>;
  /** 로그인한 실행 고리가 돌고 있는가(그쪽이 큐를 올린다) */
  active(): boolean;
  /** 기기 시각(ms) */
  now(): number;
  /** 큐를 읽고 보내고 지우는 한 번을 감싼다(실행 고리·다른 탭·서비스 워커와 겹치지 않게) */
  exclusive?<T>(run: () => Promise<T>): Promise<T>;
}

export class DeviceSync {
  readonly #d: DeviceSyncDeps;
  #running: Promise<void> | undefined;

  constructor(d: DeviceSyncDeps) {
    this.#d = d;
  }

  /** 한 바퀴. 던지지 않고, 돌고 있으면 그 바퀴를 함께 기다린다 */
  tick(): Promise<void> {
    this.#running ??= this.#run().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #run(): Promise<void> {
    if (!this.#d.active()) {
      const upload = () => runBackgroundUpload({ queue: this.#d.queue, port: this.#d.port, nowMs: this.#d.now() });
      await (this.#d.exclusive ? this.#d.exclusive(upload) : upload()).catch(() => undefined);
    }
    await this.#reportClosed().catch(() => undefined);
  }

  async #reportClosed(): Promise<void> {
    const { closeReports = [], clockOffsetMs = 0 } = await this.#d.store.meta();
    const serverNowMs = this.#d.now() + clockOffsetMs;
    for (const report of closeReports) {
      if (serverNowMs < report.roleEndsAtMs) continue;
      if (serverNowMs > report.roleEndsAtMs + REPORT_EXPIRES_MS || (await this.#report(report))) await this.#forget(report);
    }
  }

  /** 보고가 끝났으면(받았거나 다시 보내도 소용없으면) 참 */
  async #report({ eventId }: CloseReport): Promise<boolean> {
    if (await this.#hasRecordsOf(eventId)) return false;
    try {
      await this.#d.queueReport(eventId, 0);
      return true;
    } catch (error) {
      const { status, type } = (error ?? {}) as { status?: number; type?: string };
      return status === 409 || (status === 403 && (type === 'device-revoked' || type === 'device-unregistered'));
    }
  }

  async #hasRecordsOf(eventId: string): Promise<boolean> {
    const count = await this.#d.queue.count();
    if (count === 0) return false;
    return (await this.#d.queue.due(Number.MAX_SAFE_INTEGER, count)).some((record) => record.eventId === eventId);
  }

  /** 보고하는 사이 같은 회차의 끝이 새로 적혔으면 그것은 남긴다 */
  #forget(done: CloseReport): Promise<void> {
    return this.#d.store.editCloseReports((reports) => reports.filter((r) => r.eventId !== done.eventId || r.roleEndsAtMs !== done.roleEndsAtMs));
  }
}
