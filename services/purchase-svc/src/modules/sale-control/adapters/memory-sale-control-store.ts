// 시험용 메모리 sale_control 저장소. Drizzle 구현과 같은 조건부 쓰기 규칙을 지킨다(판매 중지와 명령 3의 판은 따로, ADR-0365 결정 6).
import type { SaleControlStore } from '../domain/ports.js';
import { type ClosedPause, PAUSE_WINDOW_KEEP_MS, type PlatformSalePause, type SaleControl, type SaleControlSnapshot, type SalePauseApplied, type SalePauseWrite, type SaleSuspensionApplied, type SaleSuspensionWrite } from '../domain/sale-control.js';

/**
 * 조건부 쓰기 규칙: 판(version)이 있으면 지금 판보다 클 때만 반영해, 늦게 도착한 옛 명령이 새 상태를 덮지 않게 한다.
 * 같은 명령을 다시 보내면 changed false다.
 */
export class MemorySaleControlStore implements SaleControlStore {
  readonly rows = new Map<string, SaleControl>();
  /** 전체 범위(PLATFORM) 행 */
  platform: PlatformSalePause | undefined;
  /** 참이면 snapshot이 던진다(원본을 읽지 못하는 파드, 시험용) */
  failSnapshot = false;

  /** 그 회차 행. 행이 없으면 undefined(아직 그 회차의 명령을 받지 않았다) */
  async find(eventId: string): Promise<SaleControl | undefined> {
    return this.rows.get(eventId);
  }

  /** 판매 중지(명령 2). 같은 명령을 다시 보내면 changed false, 더 새 판이 있으면 덮지 않는다 */
  async apply(write: SaleSuspensionWrite): Promise<SaleSuspensionApplied> {
    const current = this.rows.get(write.eventId);
    if (current && current.commandId === write.commandId && current.suspended === write.suspended) return { control: current, changed: false };
    if (current && write.version !== undefined && write.version <= current.revision) return { control: current, changed: false };
    const control: SaleControl = {
      ...(current ?? {}),
      eventId: write.eventId,
      paused: current?.paused ?? false,
      suspended: write.suspended,
      revision: Math.max((current?.revision ?? 0) + 1, write.version ?? 0),
      commandId: write.commandId,
      ...(write.suspensionRef !== undefined ? { suspensionRef: write.suspensionRef } : current?.suspensionRef !== undefined ? { suspensionRef: current.suspensionRef } : {}),
      reason: write.reason,
      updatedAtMs: write.nowMs,
    };
    this.rows.set(write.eventId, control);
    return { control, changed: true };
  }

  /** 명령 3(판매 일시정지). EVENT는 그 회차 행에, PLATFORM은 전체 행에 쓴다(두 판은 따로 움직인다) */
  async applyPause(write: SalePauseWrite): Promise<SalePauseApplied> {
    const cur: PlatformSalePause | SaleControl | undefined = write.scope.kind === 'EVENT' ? this.rows.get(write.scope.eventId) : this.platform;
    const curRev = cur?.pausedRevision ?? 0;
    if (cur && write.version <= curRev) {
      return { paused: cur.paused, appliedVersion: curRev, ...(cur.pausedCommandId !== undefined ? { commandId: cur.pausedCommandId } : {}), ...(cur.pausedChangedAtMs !== undefined ? { changedAtMs: cur.pausedChangedAtMs } : {}), ...(cur.pausedWindows !== undefined ? { windows: cur.pausedWindows } : {}), changed: false };
    }
    const changedAtMs = cur && cur.paused === write.paused && cur.pausedChangedAtMs !== undefined ? cur.pausedChangedAtMs : write.nowMs;
    // 풀릴 때 끝난 구간을 더하고 오래된 구간을 버린다(Drizzle 구현과 같은 규칙, ADR-0546)
    const before = cur?.pausedWindows ?? [];
    const windows: readonly ClosedPause[] =
      cur?.paused === true && !write.paused && cur.pausedChangedAtMs !== undefined
        ? [...before.filter(([, end]) => end > write.nowMs - PAUSE_WINDOW_KEEP_MS), [cur.pausedChangedAtMs, Math.max(cur.pausedChangedAtMs, write.nowMs)]]
        : before;
    const pause = { pausedWindows: windows, paused: write.paused, pausedRevision: write.version, pausedCommandId: write.commandId, pausedChangedAtMs: changedAtMs };
    if (write.scope.kind === 'EVENT') {
      const row = this.rows.get(write.scope.eventId);
      this.rows.set(write.scope.eventId, { ...(row ?? { eventId: write.scope.eventId, suspended: false, revision: 1 }), ...pause, updatedAtMs: write.nowMs });
    } else {
      this.platform = pause;
    }
    return { paused: write.paused, appliedVersion: write.version, commandId: write.commandId, changedAtMs, windows, changed: true };
  }

  /** 전체 상태 사본(파드 메모리·사본 맞추기가 읽는다). failSnapshot이 참이면 던진다 */
  async snapshot(): Promise<SaleControlSnapshot> {
    if (this.failSnapshot) throw new Error('sale_control을 읽지 못했다(시험)');
    return { events: [...this.rows.values()], ...(this.platform ? { platform: this.platform } : {}) };
  }
}
