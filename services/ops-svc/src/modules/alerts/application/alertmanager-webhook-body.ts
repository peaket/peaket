// Alertmanager 웹훅 본문(v4) 검증(계획 §3.4). 읽는 칸만 꺼내고, 어디든 `__proto__`·`constructor` 키가 있으면 거절한다(ASVS 1.5.2).
// 본문 모양이 틀리면 undefined를 돌려준다(다시 보내도 같으므로 400).
export interface AlertmanagerWebhookAlert {
  readonly status: 'firing' | 'resolved';
  readonly fingerprint: string;
  readonly startsAt: string;
  readonly endsAt?: string;
  readonly labels: Record<string, string>;
  readonly annotations: Record<string, string>;
}

/** 경보 지문은 16진 16자다(Alertmanager fingerprint) */
export const ALERT_FINGERPRINT = /^[0-9a-f]{16}$/;

const FORBIDDEN = new Set(['__proto__', 'constructor']);

/** 본문 어디든 오염 키가 있는가(배열·묶음 모두) */
function hasForbiddenKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenKey);
  if (value === null || typeof value !== 'object') return false;
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN.has(k)) return true;
    if (hasForbiddenKey(v)) return true;
  }
  return false;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isTextMap = (v: unknown): v is Record<string, string> => isObject(v) && Object.values(v).every(isText);

/** 본문 → 경보 목록. 모양이 틀리면 undefined */
export function parseAlertmanagerWebhook(body: unknown): readonly AlertmanagerWebhookAlert[] | undefined {
  if (hasForbiddenKey(body)) return undefined;
  if (!isObject(body) || !Array.isArray(body.alerts)) return undefined;
  const out: AlertmanagerWebhookAlert[] = [];
  for (const raw of body.alerts) {
    if (!isObject(raw)) return undefined;
    if (raw.status !== 'firing' && raw.status !== 'resolved') return undefined;
    if (!isText(raw.fingerprint) || !ALERT_FINGERPRINT.test(raw.fingerprint)) return undefined;
    if (!isText(raw.startsAt) || Number.isNaN(Date.parse(raw.startsAt))) return undefined;
    if (raw.endsAt !== undefined && (!isText(raw.endsAt) || Number.isNaN(Date.parse(raw.endsAt)))) return undefined;
    if (!isTextMap(raw.labels) || !isTextMap(raw.annotations)) return undefined;
    out.push({
      status: raw.status,
      fingerprint: raw.fingerprint,
      startsAt: raw.startsAt,
      ...(raw.endsAt !== undefined ? { endsAt: raw.endsAt } : {}),
      labels: raw.labels,
      annotations: raw.annotations,
    });
  }
  return out;
}
