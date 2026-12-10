// Alertmanager 경보 목록 API 원천(계획 §3.5). GET <base>/api/v2/alerts?active=true&silenced=true&inhibited=true&unprocessed=true.
// 시간 한도 기본 5초 [가정]. 응답이 5xx·JSON 틀림·시간 초과·연결 실패면 던진다(동기화가 실패 지표를 올리고 아무것도 바꾸지 않는다).
// 바깥 호출은 공용 외부 HTTP 클라이언트로만 한다(ASVS 15.3.2, ADR-0259).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { AlertmanagerListedAlert, AlertmanagerSource } from '../domain/alertmanager.js';

const PATH = '/api/v2/alerts';

export class HttpAlertmanagerSource implements AlertmanagerSource {
  readonly #client: ExternalHttpClient;
  readonly #timeoutMs: number;

  constructor(o: { baseUrl: string; timeoutMs?: number }) {
    this.#timeoutMs = o.timeoutMs ?? 5_000;
    this.#client = createExternalHttpClient({ provider: 'alertmanager', baseUrl: o.baseUrl, timeoutCapMs: this.#timeoutMs });
  }

  async list(): Promise<readonly AlertmanagerListedAlert[]> {
    const res = await this.#client.request({
      method: 'GET',
      path: PATH,
      query: { active: 'true', silenced: 'true', inhibited: 'true', unprocessed: 'true' },
      timeoutCapMs: this.#timeoutMs,
    });
    if (!res.ok) throw new Error(`alertmanager-list-${res.status}`);
    const body: unknown = await res.json();
    if (!Array.isArray(body)) throw new Error('alertmanager-list-shape');
    return body.map((item) => listedAlertOf(item));
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const textMap = (v: unknown): Record<string, string> =>
  isObject(v) ? (Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string>) : {};
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function listedAlertOf(item: unknown): AlertmanagerListedAlert {
  if (!isObject(item) || typeof item.fingerprint !== 'string' || typeof item.startsAt !== 'string') throw new Error('alertmanager-list-shape');
  const status = isObject(item.status) ? item.status : {};
  const state = status.state;
  if (state !== 'active' && state !== 'suppressed' && state !== 'unprocessed') throw new Error('alertmanager-list-shape');
  return {
    fingerprint: item.fingerprint,
    startsAt: item.startsAt,
    labels: textMap(item.labels),
    annotations: textMap(item.annotations),
    status: { state, inhibitedBy: textList(status.inhibitedBy), silencedBy: textList(status.silencedBy) },
  };
}
