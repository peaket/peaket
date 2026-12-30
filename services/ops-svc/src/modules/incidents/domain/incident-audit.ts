// 선언의 감사 기록. 요약 글은 사람이 쓴 글이라 싣지 않는다.
import type { AuditRecord } from '../../audit/index.js';
import type { Incident } from './incident.js';

export const INCIDENT_DECLARED_RECORD = 'OPS_INCIDENT_DECLARED';

export const declaredAuditOf = (i: Incident): AuditRecord => ({
  recordType: INCIDENT_DECLARED_RECORD,
  recordId: i.incidentId,
  payload: { eventId: i.eventId, commandId: i.commandId ?? null, detectionPath: i.detectionPath, actorId: i.declaredBy, role: 'commander' },
  nowMs: i.declaredAtMs,
});
