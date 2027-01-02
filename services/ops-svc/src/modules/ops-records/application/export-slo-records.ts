// 판매 시작 시간대의 단계별 목표 달성을 회차마다 파일 하나로 내보낸다(ADR-0726, docs/features/analytics.md §3.2 brz_slo_snapshot).
// 지표 창고는 오래된 값을 지우므로 창이 끝나면 곧 남긴다. 작업이 몇 번 빠져도 다음 실행이 채우도록 이틀 안에 끝난 창을 모두 다시 본다.
import { jsonLines, type OnsaleOpens, type OpsRecordIntake, type SloSource } from '../domain/ops-record.js';

/** 온세일 창(docs/features/control-tower.md '온세일 윈도우'와 같은 값) */
export const SLO_WINDOW_BEFORE_MS = 10 * 60_000;
export const SLO_WINDOW_AFTER_MS = 60 * 60_000;
/** 이만큼 앞서 끝난 창까지 본다 [가정] */
export const SLO_LOOKBACK_MS = 2 * 24 * 60 * 60_000;

export interface ExportSloRecordsResult {
  readonly events: number;
  readonly failed: number;
}

export async function exportSloRecords(d: {
  readonly opens: OnsaleOpens;
  readonly slo: SloSource;
  readonly intake: OpsRecordIntake;
  readonly nowMs: number;
  readonly onError: (eventId: string, err: unknown) => void;
}): Promise<ExportSloRecordsResult> {
  const opens = await d.opens.opensBetween(d.nowMs - SLO_LOOKBACK_MS - SLO_WINDOW_AFTER_MS, d.nowMs - SLO_WINDOW_AFTER_MS);
  // 추가 오픈은 회차의 판매 시작이 아니다. 지표의 기간은 처음 오픈이다
  const finished = opens.filter((o) => o.extra !== true);
  let failed = 0;
  for (const { eventId, opensAtMs } of finished) {
    const [fromMs, toMs] = [opensAtMs - SLO_WINDOW_BEFORE_MS, opensAtMs + SLO_WINDOW_AFTER_MS];
    try {
      const rows = (await d.slo.window(fromMs, toMs)).map((w) => ({ event_id: eventId, window_from: new Date(fromMs).toISOString(), window_to: new Date(toMs).toISOString(), ...w }));
      if (rows.length > 0) await d.intake.write('ops-slo', eventId, jsonLines(rows));
    } catch (err) {
      failed += 1;
      d.onError(eventId, err);
    }
  }
  return { events: finished.length, failed };
}
