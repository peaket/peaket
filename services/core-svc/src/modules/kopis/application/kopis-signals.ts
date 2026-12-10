// 공연예술통합전산망 전송의 지표와 로그 면(docs/observability.md 법정 처리 기한 신호, ADR-0433 결정 6).
// - kopis_report_failed_days: 연속 실패 일수(라벨 없음). 하루 넘김(D+2 00:00 KST)인데 SENT가 아닌 줄이 있는 날을
//   가장 최근 그런 날에서 거꾸로 하루씩 이어지는 만큼 센다. CS 처리함 부름의 성패와 상관없이 기록 상태로 센다.
import { Gauge, type Registry } from '@peaket/platform';

export interface KopisLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export class KopisSignals {
  readonly failedDays = new Gauge({ name: 'kopis_report_failed_days', help: '공연예술통합전산망 1일 전송의 연속 실패 일수(하루 넘김인데 아직 보내지 못한 날)', registers: [] });

  /** 지표 등록부에 단다(relay 조립이 원장 연결과 함께 부른다) */
  register(registry: Registry): void {
    registry.registerMetric(this.failedDays);
  }
}
