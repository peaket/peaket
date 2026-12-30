// IncidentDeclared 경보 보내기: Alertmanager API(POST /api/v2/alerts). 경로 설정이 이 이름을 증거 수집기와 운영 채널로 보낸다
// (deploy/platform/observability/alertmanager/alertmanager.yaml). 심각도는 붙이지 않는다: 붙이면 온콜을 다시 부르고 콘솔 경보 기록에도 남는다.
// 요약 글과 선언한 사람은 싣지 않는다. 증거 수집기는 이름표만 읽고, 운영 채널에는 콘솔에서 보라는 글만 간다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { Incident } from '../domain/incident.js';
import type { IncidentAlarm } from '../domain/ports.js';

/** 증거 수집기의 이름과 같다(services/evidence-collector INCIDENT_DECLARED) */
export const INCIDENT_DECLARED = 'IncidentDeclared';
/** 선언은 한 번 알리면 끝나는 일이라 이 시간 뒤 저절로 풀린다 [가정] */
const ALARM_FIRES_MS = 10 * 60_000;
const TIMEOUT_MS = 5_000;

export class AlertmanagerIncidentAlarm implements IncidentAlarm {
  readonly #client: ExternalHttpClient;

  constructor(o: { baseUrl: string; fetch?: typeof fetch }) {
    this.#client = createExternalHttpClient({ provider: 'alertmanager', baseUrl: o.baseUrl, timeoutCapMs: TIMEOUT_MS, ...(o.fetch ? { fetch: o.fetch } : {}) });
  }

  async send(incident: Incident, nowMs: number): Promise<void> {
    const alert = {
      labels: { alertname: INCIDENT_DECLARED, kind: 'incident', incident_id: incident.incidentId, ...(incident.eventId !== null ? { event_id: incident.eventId } : {}) },
      annotations: { summary: '인시던트를 선언했습니다. 관제 콘솔에서 봅니다.' },
      startsAt: new Date(incident.declaredAtMs).toISOString(),
      endsAt: new Date(nowMs + ALARM_FIRES_MS).toISOString(),
    };
    const res = await this.#client.request({ method: 'POST', path: '/api/v2/alerts', headers: { 'content-type': 'application/json' }, body: JSON.stringify([alert]) });
    await res.body?.cancel().catch(() => undefined);
    if (!res.ok) throw new Error(`alertmanager-post-${res.status}`);
  }
}
