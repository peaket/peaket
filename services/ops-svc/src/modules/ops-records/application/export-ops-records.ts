// 운영 명령과 CS 건을 회차마다 파일 하나로 내보낸다(ADR-0703). 회차의 줄을 늘 전부 쓰므로 앞 실행이 빠졌어도 다음 실행이 채운다.
import { jsonLines, type OpsRecordIntake, type OpsRecordSource } from '../domain/ops-record.js';

/** 이 기간에 바뀐 회차만 다시 쓴다. 봇·이의가 확정되는 R2(오픈 7일 뒤)를 덮는다 [가정] */
export const EXPORT_LOOKBACK_MS = 8 * 24 * 60 * 60_000;

export interface ExportOpsRecordsResult {
  readonly events: number;
  readonly failed: number;
}

export async function exportOpsRecords(d: {
  readonly source: OpsRecordSource;
  readonly intake: OpsRecordIntake;
  readonly nowMs: number;
  readonly onError: (eventId: string, err: unknown) => void;
}): Promise<ExportOpsRecordsResult> {
  const events = await d.source.changedEvents(d.nowMs - EXPORT_LOOKBACK_MS);
  let failed = 0;
  for (const eventId of events) {
    try {
      const [commands, cases] = await Promise.all([d.source.commands(eventId), d.source.cases(eventId)]);
      if (commands.length > 0) await d.intake.write('ops-command', eventId, jsonLines(commands));
      if (cases.length > 0) await d.intake.write('ops-case', eventId, jsonLines(cases));
    } catch (err) {
      failed += 1;
      d.onError(eventId, err);
    }
  }
  return { events: events.length, failed };
}
