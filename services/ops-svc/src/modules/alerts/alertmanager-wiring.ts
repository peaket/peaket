// 경보 웹훅·동기화의 시작 조립(계획 §3.7). main.ts가 서비스를 만든 뒤 부른다.
// - PEAKET_ALERTMANAGER_URL이 없으면 동기화를 돌리지 않고 경고 한 줄이다.
// - 토큰은 local·ci만 없어도 열고(경고), 그 밖은 startAlertWebhookListener가 시작을 막는다(InternalTokenGuard와 같은 규칙).
// - 리스너를 여는가는 webhookListen이 정한다: local·ci에서 웹훅·동기화 값이 모두 없으면 열지 않는다(단위 시험이 8081을 겹쳐 잡지 않게).
import type { AlertLinkPolicy, AlertRecordStore } from './domain/alert-record.js';
import { AlertmanagerSync } from './application/alertmanager-sync.js';
import { HttpAlertmanagerSource } from './adapters/http-alertmanager-source.js';

export const ALERT_WEBHOOK_PORT_DEFAULT = 8081;
const OPEN_ENVS = ['local', 'ci'] as const;

const trimmed = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== '' ? v.trim() : undefined);

export interface AlertWebhookOptions {
  readonly port: number;
  readonly token: string | undefined;
  readonly tokenRequired: boolean;
}

export interface AlertmanagerWiring {
  readonly sync: AlertmanagerSync | null;
  readonly webhook: AlertWebhookOptions;
  /** 웹훅 리스너를 여는가: staging·prod·demo는 늘, local·ci는 값(PORT·TOKEN·ALERTMANAGER_URL)이 하나라도 있을 때만 */
  readonly webhookListen: boolean;
  readonly links: AlertLinkPolicy;
  readonly warnings: readonly string[];
}

/** 환경 값 → 동기화·웹훅·링크 판정·경고. main이 경고를 service.logger.warn으로 남긴다 */
export function alertmanagerFromEnv(
  env: Record<string, string | undefined>,
  d: {
    readonly store: AlertRecordStore;
    readonly runbookMissing: { inc(): void };
    readonly syncFailures: { inc(): void };
    readonly now: () => number;
  },
): AlertmanagerWiring {
  const warnings: string[] = [];
  const envName = trimmed(env.PEAKET_ENV) ?? 'prod';
  // 토큰이 꼭 있어야 하는가(InternalTokenGuard와 같은 규칙). local·ci만 없어도 된다
  const tokenRequired = !(OPEN_ENVS as readonly string[]).includes(envName);
  const token = trimmed(env.PEAKET_ALERT_WEBHOOK_TOKEN);
  const port = Number(trimmed(env.PEAKET_ALERT_WEBHOOK_PORT) ?? ALERT_WEBHOOK_PORT_DEFAULT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PEAKET_ALERT_WEBHOOK_PORT가 1~65535 정수가 아니다: ${env.PEAKET_ALERT_WEBHOOK_PORT}`);
  const hosts = new Set(
    (env.PEAKET_OPS_ALERT_LINK_HOSTS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
  );
  const grafanaBase = trimmed(env.PEAKET_OPS_GRAFANA_URL);
  const links: AlertLinkPolicy = { hosts, ...(grafanaBase !== undefined ? { grafanaBase } : {}) };

  const url = trimmed(env.PEAKET_ALERTMANAGER_URL);
  // 리스너를 여는가. local·ci에서 webhook·동기화 값을 하나도 안 주면 열지 않는다(빈 값은 준 것이 아니다).
  // 배포 local·ci는 values.yaml이 PEAKET_ALERT_WEBHOOK_PORT=8081을 주므로 지금처럼 열린다
  const explicit = trimmed(env.PEAKET_ALERT_WEBHOOK_PORT) !== undefined || token !== undefined || url !== undefined;
  const webhookListen = !(OPEN_ENVS as readonly string[]).includes(envName) || explicit;
  if (url === undefined) warnings.push('PEAKET_ALERTMANAGER_URL이 없어 Alertmanager 경보 목록 동기화를 돌리지 않는다');
  if (token === undefined && !tokenRequired) warnings.push('PEAKET_ALERT_WEBHOOK_TOKEN이 없어 경보 웹훅을 토큰 없이 연다(local·ci만)');

  const sync =
    url === undefined
      ? null
      : new AlertmanagerSync({ source: new HttpAlertmanagerSource({ baseUrl: url }), store: d.store, links, runbookMissing: d.runbookMissing, syncFailures: d.syncFailures, now: d.now });

  return { sync, webhook: { port, token, tokenRequired }, webhookListen, links, warnings };
}
