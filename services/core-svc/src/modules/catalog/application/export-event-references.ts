// 회차 기준 자료를 분석 수집 자리에 넘긴다(docs/features/analytics.md §3.2, ADR-0664). core-svc 릴레이의 리더 하나가 10분마다 부른다.
// 이 자료가 없으면 마감 실행기는 마감할 회차를 알지 못해 확정 집계(리포트·판매 요약)를 하나도 만들지 않는다.
import type { Clock } from '@peaket/platform';
import { EVENT_REFERENCE_KEEP_MS, EVENT_REFERENCE_LEAD_MS, eventReferenceFiles, type AnalyticsIntake, type EventReferenceSource } from '../domain/event-reference.js';

export const EVENT_REFERENCE_EXPORT_EVERY_MS = 10 * 60_000;

export class ExportEventReferences {
  /** 이 프로세스가 이미 넘긴 파일. 다시 떠도 수집 자리가 같은 경로를 덮어쓰지 않는다 */
  readonly #sent = new Set<string>();

  constructor(
    private readonly source: EventReferenceSource,
    private readonly intake: AnalyticsIntake,
    private readonly clock: Clock,
  ) {}

  /** 새로 넘긴 파일 수를 돌려준다. 하나라도 쓰지 못하면 던지고, 다음 바퀴가 남은 것부터 다시 한다 */
  async run(): Promise<number> {
    const now = this.clock.now();
    const rounds = await this.source.list({ openBefore: new Date(now + EVENT_REFERENCE_LEAD_MS), startsAfter: new Date(now - EVENT_REFERENCE_KEEP_MS) });
    const files = rounds.flatMap(({ event, seats }) => eventReferenceFiles(event, seats)).filter((file) => !this.#sent.has(file.path));
    for (const file of files) {
      await this.intake.put(file);
      this.#sent.add(file.path);
    }
    return files.length;
  }
}
