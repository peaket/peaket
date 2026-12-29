// Alertmanager가 보낸 경보 기록(ops_alert_record)의 계약(docs/data.md ops_alert_record, F-01-11-s5, ADR-0145 결정 9).
// alertId는 Alertmanager 경보 지문(16진 16자)이다. alertId마다 FIRING 행은 하나이고, 새 startsAt이 오면 앞 행을 RESOLVED로 닫는다.
// 런북·대시보드 링크 판정은 콘솔 safeAlertHref(apps/console-host/src/shared/lib/links.ts)와 같은 규칙이다(https·사용자 정보 없음·포트 없음·호스트 정확히 같음).
import type { OpsAlertSeverity } from './ops-alert.js';

export interface AlertRecordInput {
  readonly alertId: string;
  readonly severity: OpsAlertSeverity;
  readonly kind: string;
  readonly title: string;
  readonly startsAtMs: number;
  readonly eventId?: string;
  readonly journey?: string;
  readonly dependency?: string;
  readonly runbookUrl?: string;
  readonly dashboardUrl?: string;
  readonly exploreUrl?: string;
}

/** 목록·알림 본문으로 읽는 기록 한 행 */
export interface AlertRecord extends AlertRecordInput {
  readonly endsAtMs?: number;
  readonly foldedUnder?: string;
}

export interface AlertRecordStore {
  /** (alertId, startsAt) 한 행. 새로 넣었을 때만 inserted. 같은 alertId의 다른 FIRING 행은 RESOLVED(ends_at = 새 startsAt) */
  upsertFiring(i: AlertRecordInput & { receivedAtMs: number }): Promise<{ inserted: boolean }>;
  /** FIRING 행을 푼다. startsAtMs가 있으면 그 행만. 없던 행이면 false */
  resolve(i: { alertId: string; startsAtMs?: number; endsAtMs: number }): Promise<boolean>;
  /** FIRING 행의 folded_under를 바꾼다. 바뀌었을 때만 true */
  setFold(i: { alertId: string; foldedUnder: string | null }): Promise<boolean>;
  listFiring(): Promise<readonly { alertId: string; foldedUnder?: string }[]>;
}

/** 콘솔 목록용 읽기(GET /v1/ops/alerts). ops_alert와 합칠 때도 같은 차례·limit 규칙을 쓴다 */
export interface AlertRecordList {
  list(q: { eventKey?: string; resolvedSinceMs: number; limit: number }): Promise<readonly AlertRecord[]>;
}

/**
 * 지난 경보 읽기(GET /v1/ops/alert-records, 인시던트 리플레이). [fromMs, toMs)와 겹쳐 걸려 있던 경보를 시작한 차례로 limit건까지 준다.
 * eventKey를 주면 그 회차의 경보와 회차가 없는 경보를 함께 준다: 결제사 장애처럼 모두에게 걸린 경보도 그 회차의 사고 원인일 수 있다
 */
export interface AlertRecordHistory {
  overlapping(q: { fromMs: number; toMs: number; eventKey?: string; limit: number }): Promise<readonly AlertRecord[]>;
}

export interface AlertLinkPolicy {
  readonly hosts: ReadonlySet<string>;
  readonly grafanaBase?: string;
}

/** ops-svc 웹훅 경로(전용 포트 8081, ADR-0447 결정 1) */
export const ALERT_WEBHOOK_PATH = '/internal/v1/alertmanager/webhook';

/** 계약 열거의 여정 일곱(asyncapi OpsAlert.journey). live/domain/alert-body.ts의 ALERT_JOURNEYS와 같은 값이다 */
export const ALERT_RECORD_JOURNEYS = ['detail', 'queue_entry', 'queue_state', 'hold', 'seat_status', 'payment_accept', 'payment_confirm'] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * https, 사용자 정보 없음, 포트 없음, 호스트가 목록과 정확히 같을 때만 true(콘솔 safeAlertHref와 같은 판정).
 * 상대 주소·`//`로 시작하는 주소는 허용하지 않는다. 이 함수는 주소를 부르지 않는다(control-tower:254).
 */
export function allowedAlertLink(url: string | undefined, hosts: ReadonlySet<string>): boolean {
  if (url === undefined) return false;
  const text = url.trim();
  if (text === '') return false;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.port !== '') return false;
  return hosts.has(parsed.hostname);
}

/**
 * 대시보드 주소가 `/`로 시작하고(`//`는 아님) Grafana 원점이 있으면 그 원점을 앞에 붙인다.
 * `//evil.example/d/x`처럼 다른 호스트로 가는 상대 주소는 받은 그대로 둔다(리뷰 FR-3).
 */
export function resolveDashboardUrl(raw: string | undefined, grafanaBase: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const text = raw.trim();
  if (text === '') return undefined;
  if (!text.startsWith('/') || text.startsWith('//') || grafanaBase === undefined || grafanaBase.trim() === '') return text;
  return `${grafanaBase.trim().replace(/\/+$/, '')}${text}`;
}

/** 런북이나 대시보드가 비었거나 허용 밖이면 그 행에 한 번 센다(계획 §3.7). 웹훅·동기화가 같은 판정을 쓴다 */
export function alertRecordMissingLink(i: AlertRecordInput, links: AlertLinkPolicy): boolean {
  return !allowedAlertLink(i.runbookUrl, links.hosts) || !allowedAlertLink(i.dashboardUrl, links.hosts);
}

/**
 * Alertmanager 라벨·주석 → 기록 입력(웹훅과 목록 동기화가 같은 매핑을 쓴다).
 * 남기는 것은 라벨 다섯(alertname·severity·kind·event_id·journey·dependency 가운데 정한 것)과 주석 넷뿐이다.
 * title은 summary를 maskPiiText로 한 번 더 가린 글(없으면 경보 이름)이다. severity가 sev1~sev3가 아니면 undefined.
 */
export function alertRecordOf(
  o: { alertId: string; startsAt: string; labels: Record<string, string>; annotations: Record<string, string> },
  links: AlertLinkPolicy,
  mask: (text: string) => string,
): AlertRecordInput | undefined {
  const severity = o.labels.severity;
  if (severity !== 'sev1' && severity !== 'sev2' && severity !== 'sev3') return undefined;
  const startsAtMs = Date.parse(o.startsAt);
  if (Number.isNaN(startsAtMs)) return undefined;
  const summary = o.annotations.summary;
  const title = summary !== undefined && summary.trim() !== '' ? mask(summary) : (o.labels.alertname ?? '');
  const eventId = o.labels.event_id !== undefined && UUID.test(o.labels.event_id) ? o.labels.event_id.toLowerCase() : undefined;
  const journey = o.labels.journey !== undefined && (ALERT_RECORD_JOURNEYS as readonly string[]).includes(o.labels.journey) ? o.labels.journey : undefined;
  const dashboardUrl = resolveDashboardUrl(o.annotations.dashboard_url, links.grafanaBase);
  const text = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== '' ? v : undefined);
  return {
    alertId: o.alertId,
    severity: severity.toUpperCase() as OpsAlertSeverity,
    kind: text(o.labels.kind) ?? 'hygiene',
    title,
    startsAtMs,
    ...(eventId !== undefined ? { eventId } : {}),
    ...(journey !== undefined ? { journey } : {}),
    ...(text(o.labels.dependency) !== undefined ? { dependency: text(o.labels.dependency)! } : {}),
    ...(text(o.annotations.runbook_url) !== undefined ? { runbookUrl: text(o.annotations.runbook_url)! } : {}),
    ...(dashboardUrl !== undefined ? { dashboardUrl } : {}),
    ...(text(o.annotations.explore_url) !== undefined ? { exploreUrl: text(o.annotations.explore_url)! } : {}),
  };
}
