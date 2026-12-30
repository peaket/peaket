// 인시던트 모듈의 포트. 도메인과 응용은 명령 저장소·경보 저장소·Alertmanager를 모른다.
import type { TimelineLine } from '../../reports/index.js';
import type { Incident, TriggerCommand } from './incident.js';

/** 운영 명령 읽기 */
export interface IncidentCommands {
  /** sinceMs 뒤에 실행한, 선언 기준에 든 명령(최신순). eventId를 주면 그 회차와 회차 하나에 걸리지 않은 것 */
  triggers(q: { readonly sinceMs: number; readonly eventId?: string }): Promise<readonly TriggerCommand[]>;
  /** 선언 기준에 든 실행한 명령 하나 */
  trigger(commandId: string): Promise<TriggerCommand | undefined>;
  /** 그 시간의 명령 사건(시간순, limit줄까지) */
  events(q: { readonly eventId?: string; readonly fromMs: number; readonly toMs: number; readonly limit: number }): Promise<readonly TimelineLine[]>;
}

/** 겹쳐 걸려 있던 경보(시작한 차례). eventId를 주면 그 회차와 회차 없는 경보 */
export interface IncidentAlerts {
  overlapping(q: { readonly eventId?: string; readonly fromMs: number; readonly toMs: number; readonly limit: number }): Promise<readonly TimelineLine[]>;
}

export interface IncidentIdempotency {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}

export interface IncidentStore {
  /** 처음 온 요청이면 넣고 감사를 남긴다. 같은 멱등 키로 다시 온 요청이면 처음 것을 준다. 이미 선언한 명령이면 undefined */
  declare(incident: Incident, idem: IncidentIdempotency): Promise<Incident | undefined>;
  get(incidentId: string): Promise<Incident | undefined>;
  list(q: { readonly sinceMs: number; readonly eventId?: string }): Promise<readonly Incident[]>;
  /** 경보를 아직 보내지 않은 선언(오래된 것부터) */
  unsent(limit: number): Promise<readonly Incident[]>;
  markSent(incidentId: string, atMs: number): Promise<void>;
}

/** 선언을 알리는 경보(IncidentDeclared). 증거 수집기가 받아 그때의 데이터베이스 상태를 떠 둔다 */
export interface IncidentAlarm {
  send(incident: Incident, nowMs: number): Promise<void>;
}

/** 회차 이름. 모르면 undefined */
export interface EventNames {
  nameOf(eventId: string): Promise<string | undefined>;
}
