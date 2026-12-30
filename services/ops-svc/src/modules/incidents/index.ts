// 인시던트 모듈 공개 면(C-T34, ADR-0704).
export { IncidentsModule, type IncidentsModuleDeps } from './incidents.module.js';
export { Incidents, type DeclareInput, type IncidentsDeps } from './application/incidents.js';
export { SendIncidentAlarms } from './application/send-incident-alarms.js';
export { AlertmanagerIncidentAlarm, INCIDENT_DECLARED } from './adapters/alertmanager-incident-alarm.js';
export { RecordedAlerts } from './adapters/recorded-alerts.js';
export { DrizzleIncidentCommands } from './adapters/db/drizzle-incident-commands.js';
export { DrizzleIncidentStore } from './adapters/db/drizzle-incident-store.js';
export { MemoryIncidentStore, StoredIncidentCommands } from './adapters/memory-incidents.js';
export type { EventNames, IncidentAlarm, IncidentAlerts, IncidentCommands, IncidentIdempotency, IncidentStore } from './domain/ports.js';
export { detectionPathOf, type DetectionPath, type Incident, type IncidentView, type TriggerCommand } from './domain/incident.js';
export { postmortemDraftOf } from './domain/postmortem.js';
