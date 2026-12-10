// Alertmanager 웹훅 받기(계획 §3.4, docs/features/control-tower.md:254, ADR-0145 결정 9).
// 200: 처리함, 400: 본문 틀림(다시 보내도 같다), 503: 저장 실패(Alertmanager가 다시 보낸다).
// ops-svc는 경보에 실린 주소를 부르지 않는다. 링크 판정은 저장·지표에만 쓴다.
import { maskPiiText } from '@peaket/platform';
import { alertRecordMissingLink, alertRecordOf, type AlertLinkPolicy, type AlertRecordStore } from '../domain/alert-record.js';
import { parseAlertmanagerWebhook } from './alertmanager-webhook-body.js';

export class ReceiveAlertmanagerWebhook {
  constructor(
    private readonly d: {
      readonly store: AlertRecordStore;
      readonly links: AlertLinkPolicy;
      readonly runbookMissing: { inc(): void };
      readonly now: () => number;
    },
  ) {}

  async handle(body: unknown): Promise<{ status: 200 | 400 | 503 }> {
    const alerts = parseAlertmanagerWebhook(body);
    if (alerts === undefined) return { status: 400 };
    let failed = false;
    for (const alert of alerts) {
      const input = alertRecordOf({ alertId: alert.fingerprint, startsAt: alert.startsAt, labels: alert.labels, annotations: alert.annotations }, this.d.links, maskPiiText);
      // 심각도 밖(none·warning·없음)은 기록하지 않는다. 본문은 바른 모양이므로 200이다
      if (input === undefined) continue;
      try {
        if (alert.status === 'firing') {
          const { inserted } = await this.d.store.upsertFiring({ ...input, receivedAtMs: this.d.now() });
          if (inserted && alertRecordMissingLink(input, this.d.links)) this.d.runbookMissing.inc();
        } else {
          await this.d.store.resolve({ alertId: input.alertId, startsAtMs: input.startsAtMs, endsAtMs: Date.parse(alert.endsAt ?? alert.startsAt) });
        }
      } catch {
        failed = true;
      }
    }
    return { status: failed ? 503 : 200 };
  }
}
