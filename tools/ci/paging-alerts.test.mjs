// 호출하는 SEV2의 목록이 경보 규칙과 어긋나지 않는지 본다(C-T82 ③, ADR-0719 결정 3, ADR-0721, docs/observability.md §5 '호출하는 경보').
// 규칙이 언제 부르는지는 deploy/platform/observability/test/paging.test.yaml이 본다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const OBS = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'deploy/platform/observability');
const alertsIn = (dir) => readdirSync(join(OBS, dir)).flatMap((f) => parse(readFileSync(join(OBS, dir, f), 'utf8')).spec.groups.flatMap((g) => g.rules.filter((r) => r.alert)));
const ALERTS = [...alertsIn('alerts'), ...alertsIn('rules')];
const SEV2 = ALERTS.filter((r) => r.labels.severity === 'sev2');
const PAGE = ALERTS.find((r) => r.alert === 'OnsaleSev2Page');
/** 식의 ALERTS 고르기마다 이름들과 나머지 조건 */
const SELECTED = [...PAGE.expr.matchAll(/alertname=~?"([^"]+)"(?:,(\w+)=~"([^"]+)")?/g)].map(([, names, label, values]) => ({ names: names.split('|'), label, values }));
const isPaged = ({ alert, labels }) => SELECTED.some((s) => s.names.includes(alert) && (!s.label || labels[s.label] === undefined || new RegExp(`^(?:${s.values})$`).test(labels[s.label])));

test('C-T82 ③ 호출 목록의 이름은 모두 지금 있는 SEV2 경보다', () => {
  const known = new Set(SEV2.map((r) => r.alert));
  const names = SELECTED.flatMap((s) => s.names);
  assert.ok(names.length > 0);
  assert.deepEqual(names.filter((n) => !known.has(n)), []);
});

test('C-T82 ③ 여정이나 의존성이 결제·입장인 SEV2는 빠짐없이 호출 목록에 있다', () => {
  const ofPaymentOrEntry = SEV2.filter(({ labels }) => ['queue_entry', 'payment_accept', 'payment_confirm'].includes(labels.journey) || ['payment-gateway', 'payment-svc', 'admission-ctrl', 'queue-svc'].includes(labels.dependency));
  assert.ok(ofPaymentOrEntry.length > 0);
  assert.deepEqual(ofPaymentOrEntry.filter((r) => !isPaged(r)).map((r) => r.alert), []);
});

test('C-T82 ③ 결제·입장이 아닌 SEV2는 호출하지 않는다', () => {
  for (const name of ['slo_onsale_slow_burn:hold', 'slo_onsale_slow_burn:seat_status', 'outbox_relay_lag_high', 'realtime_gw_degraded', 'settlement_webhook_signature_invalid']) {
    const [alert, journey] = name.split(':');
    const rule = SEV2.find((r) => r.alert === alert && (!journey || r.labels.journey === journey));
    assert.ok(rule, `${name} 경보가 없다`);
    assert.equal(isPaged(rule), false, name);
  }
});
