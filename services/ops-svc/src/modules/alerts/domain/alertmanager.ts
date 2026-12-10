// Alertmanager 경보 목록 API 계약(F-01-11-s5 계획 §3.5). 정본: docs/observability.md §5 '경보 묶기와 억제'(437행).
// 억제된 경보는 Alertmanager가 어느 받는 곳에도 보내지 않으므로, ops-svc가 목록 API를 30초 [가정]마다 읽어 접힌 줄(foldedUnder)과 해제를 메운다.
export const ALERT_SYNC_INTERVAL_MS = 30_000;
/** 성공한 읽기에서 연달아 이만큼 없으면 RESOLVED(약 1분). 한 번으로 하면 Alertmanager 재시작 직후 거짓 해제가 난다(계획 §7 4) */
export const ALERT_ABSENT_POLLS_TO_RESOLVE = 2;

export interface AlertmanagerListedAlert {
  readonly fingerprint: string;
  readonly startsAt: string;
  readonly labels: Record<string, string>;
  readonly annotations: Record<string, string>;
  readonly status: {
    readonly state: 'active' | 'suppressed' | 'unprocessed';
    readonly inhibitedBy: readonly string[];
    readonly silencedBy: readonly string[];
  };
}

export interface AlertmanagerSource {
  list(): Promise<readonly AlertmanagerListedAlert[]>;
}
