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
  /** 답에 실린 서버 시각(ms). 읽지 못했으면 undefined */
  queueReport(eventId: string, pendingUploads: number): Promise<number | undefined>;
  /** 로그인한 실행 고리가 돌고 있는가(그쪽이 큐를 올린다) */
  active(): boolean;
  /** 기기 시각(ms) */
  now(): number;
  /** 큐를 읽고 보내고 지우는 한 번을 감싼다(실행 고리·다른 탭·서비스 워커와 겹치지 않게) */
  exclusive?<T>(run: () => Promise<T>): Promise<T>;
}

export class DeviceSync {
  readonly #d: DeviceSyncDeps;
  #uploading: Promise<void> | undefined;
  #reporting: Promise<void> | undefined;

  constructor(d: DeviceSyncDeps) {
    this.#d = d;
  }

  /**
   * 한 바퀴. 던지지 않는다. 올리기와 마감 보고는 따로 돌아, 답이 늦은 올리기가 기록이 없는 회차의 보고를 막지 않는다.
   * 이번에 다 올라간 회차는 올리기가 끝난 뒤 바로 보고한다.
   */
  async tick(): Promise<void> {
    const uploading = this.#upload();
    const tried = new Set<string>();
    await this.#reportClosed(tried);
    await uploading;
    await this.#reportClosed(tried);
  }

  /** 남은 기록을 올린다. 올리는 중이면 그것을 함께 기다린다 */
  #upload(): Promise<void> {
    const { queue, port, active, now, exclusive } = this.#d;
    if (this.#uploading) return this.#uploading;
    if (active()) return Promise.resolve();
    const run = async () => void (await runBackgroundUpload({ queue, port, nowMs: now() }));
    this.#uploading = (exclusive ? exclusive(run) : run())
      .catch(() => undefined)
      .finally(() => {
        this.#uploading = undefined;
      });
    return this.#uploading;
  }

  /** tried는 이 바퀴에서 이미 보고해 본 회차다. 실패한 보고는 다음 바퀴에 다시 한다 */
  #reportClosed(tried: Set<string>): Promise<void> {
    this.#reporting ??= this.#reportDue(tried)
      .catch(() => undefined)
      .finally(() => {
        this.#reporting = undefined;
      });
    return this.#reporting;
  }

  async #reportDue(tried: Set<string>): Promise<void> {
    const { closeReports = [], clockOffsetMs } = await this.#d.store.meta();
    const serverNowMs = this.#d.now() + (clockOffsetMs ?? 0);
    for (const report of closeReports) {
      if (serverNowMs < report.roleEndsAtMs) continue;
      if (serverNowMs > report.roleEndsAtMs + REPORT_EXPIRES_MS) {
        await this.#forget(report);
        continue;
      }
      if (tried.has(report.eventId) || (await this.#hasRecordsOf(report.eventId))) continue;
      tried.add(report.eventId);
      if (await this.#report(report, clockOffsetMs !== undefined)) await this.#forget(report);
    }
  }

  /** 보고가 끝났으면(마감에 세는 보고를 받았거나 다시 보내도 소용없으면) 참 */
  async #report({ eventId, roleEndsAtMs }: CloseReport, clockKnown: boolean): Promise<boolean> {
    try {
      const receivedAtMs = await this.#d.queueReport(eventId, 0);
      // 서버는 역할 유효 끝 뒤에 받은 보고만 센다. 기기 시계가 빨라 일찍 보냈으면 다시 보낸다
      return receivedAtMs === undefined ? clockKnown : receivedAtMs >= roleEndsAtMs;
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
