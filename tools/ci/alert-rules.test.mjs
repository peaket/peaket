// realtime-gw 경보 규칙(deploy/platform/observability/alerts/realtime-gw.yaml)의 정적 시험(묶음 BAT-080 G5, RG-02).
// 정본: docs/observability.md §5 SEV2·G-06, docs/features/seat-hold.md §7 '전파 Degraded 자동 전환', ADR-0298.
// - realtime_gw_degraded == 1이면 for 0m으로 바로 SEV2
// - realtime_gw_buffer_slow_connections / realtime_gw_connections >= 0.05가 30초면 SEV2(분모는 realtime_gw_connections)
// - 묶음 대기 p99 150ms 경보는 경고(5분)이고, docs/observability.md §5 512행대로 histogram_quantile 대신
//   le="150.0" 경계 칸의 비율(150ms 넘는 비율 > 1%)로 계산한다. Degraded 동안에는 realtime_gw_degraded가 갈음한다
// 실행(저장소 뿌리): node --test tools/ci/alert-rules.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'realtime-gw.yaml');

function rules() {
  assert.ok(existsSync(FILE), '경보 규칙 파일이 없다: deploy/platform/observability/alerts/realtime-gw.yaml');
  const docs = parseAllDocuments(readFileSync(FILE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'realtime-gw');
  assert.equal(pr.metadata.namespace, 'observability');
  const groups = pr.spec.groups ?? [];
  assert.equal(groups.length, 1, '규칙 묶음 하나');
  assert.equal(groups[0].name, 'realtime-gw');
  return groups[0].rules ?? [];
}

test('RG-02 realtime_gw_degraded는 ==1에_for0m으로바로SEV2이고_버퍼포화비율은_분모가realtime_gw_connections이며_5%30초SEV2다', () => {
  const all = rules();
  const by = (name) => {
    const hits = all.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `경보 ${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  const degraded = by('realtime_gw_degraded');
  assert.equal(degraded.expr, 'realtime_gw_degraded == 1');
  assert.equal(String(degraded.for), '0m', 'Degraded는 즉시(0m) 울린다');
  assert.equal(degraded.labels.severity, 'sev2');
  assert.equal(degraded.labels.dependency, 'realtime-gw');

  const slow = by('realtime_gw_buffer_slow_connections');
  // 분모가 realtime_gw_connections여야 한다. _total·connections_total 같은 다른 지표면 비율이 틀어진다
  assert.equal(slow.expr, 'realtime_gw_buffer_slow_connections / realtime_gw_connections >= 0.05');
  assert.equal(String(slow.for), '30s');
  assert.equal(slow.labels.severity, 'sev2');
  assert.equal(slow.labels.dependency, 'realtime-gw');
  // 경계: 5% 미만이거나 30초보다 짧으면 울리지 않는다(값은 식과 for에서 온다)
  assert.match(slow.expr, />=\s*0\.05$/);
  assert.notEqual(String(slow.for), '5m');

  // 경보 이름이 겹치지 않고, 모든 경보는 런북과 게임데이를 가리킨다
  assert.equal(new Set(all.map((r) => r.alert)).size, all.length);
  // 심각도: Degraded·버퍼는 SEV2, 묶음 대기 p99는 경고로 SEV3 sev3(티켓, docs/features/seat-hold.md §7 443행, docs/observability.md §5 심각도 표)
  assert.deepEqual(
    all.map((r) => [r.alert, r.labels?.severity]).sort(),
    [
      ['realtime_gw_batch_wait_p99_high', 'sev3'],
      ['realtime_gw_buffer_slow_connections', 'sev2'],
      ['realtime_gw_degraded', 'sev2'],
    ],
    '경보 셋의 심각도',
  );
  for (const r of all) {
    assert.match(r.annotations?.summary ?? '', /\S/, `${r.alert}: summary`);
    assert.match(r.annotations?.runbook_url ?? '', /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\//, `${r.alert}: runbook_url`);
  }
});

test('RG-02 묶음대기p99경보는_histogram_quantile대신_le150경계칸비율1%가_5분이면울리는_경고다', () => {
  const all = rules();
  const p99 = all.filter((r) => r.alert === 'realtime_gw_batch_wait_p99_high');
  assert.equal(p99.length, 1, '묶음 대기 p99 경보가 하나가 아니다');
  const r = p99[0];
  assert.equal(String(r.for), '5m');
  // 150ms [가정]를 5분 넘는다는 경고이고 경보 라벨은 SEV3 sev3(티켓)다(docs/features/seat-hold.md §7 443행). SEV2가 아니다
  assert.equal(r.labels.severity, 'sev3', '묶음 대기 p99 경보는 SEV3 sev3다(SEV2 아님)');
  // 정본 docs/observability.md §5 512행: 지연 경보는 histogram_quantile 대신 경계 칸(le=150)의 비율로 쓴다
  assert.doesNotMatch(r.expr, /histogram_quantile/, 'histogram_quantile을 썼다(경계 칸 비율로 계산해야 한다)');
  assert.match(r.expr, /realtime_gw_batch_wait_ms_bucket\{[^}]*le\s*=\s*["']150\.0["']/, 'le="150.0" 경계 칸이 없다');
  assert.match(r.expr, /realtime_gw_batch_wait_ms_count/, '분모가 realtime_gw_batch_wait_ms_count가 아니다');
  assert.match(r.expr, /\/\s*sum\(/, '경계 칸 비율(나눗셈)이 아니다');
  // 150ms 넘는 비율 > 1% (또는 150ms 이하 비율 < 99%)
  assert.ok(/>\s*0?\.01\b/.test(r.expr) || /<\s*0?\.99\b/.test(r.expr), `1% 기준이 없다: ${r.expr}`);
  assert.match(r.expr, /\[5m\]/, '5분 창이 아니다');
  // Degraded가 아닐 때만 참이어야 한다(아니면 Degraded 동안 두 경보가 함께 울린다)
  assert.match(r.expr, /and on\(\)\s*\(sum\(realtime_gw_degraded\) == 0\)/);
  const desc = r.annotations?.description ?? '';
  for (const want of ['150ms', '1%', '5분']) assert.ok(desc.includes(want), `설명에 ${want}가 없다: ${desc}`);
  assert.match(desc, /갈음/);
});

test('RG-02 경보 규칙 주석에_RB-23·G-06과_SEV2근거가있고_비밀값이없다 [ASVS v5.0.0-13.1.4]', () => {
  const text = readFileSync(FILE, 'utf8');
  for (const want of ['RB-23', 'RB-06', 'G-06', 'SEV2', 'docs/observability.md §5']) assert.ok(text.includes(want), want);
  // 경보 파일에 자격 증명·토큰 값을 두지 않는다
  assert.doesNotMatch(text, /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

// ---------------------------------------------------------------------------
// V-T52 ⑪ 나머지 경보 규칙(OPS-100, F-01-10)의 정적 시험.
// 정본: docs/observability.md §5 'OPS-100 규칙과 이름이 없던 지표'·심각도 표, docs/verification.md V-T52.
// 합성 시계열 시험(V-T52 ①~⑩)은 deploy/platform/observability/test/ops-100.test.yaml이 맡고,
// 이 절은 규칙 파일이 정본의 이름·라벨·for·주석·임계를 그대로 갖는지와 다른 규칙 파일과 이름이 겹치지 않는지를 본다.
// ---------------------------------------------------------------------------
const OPS_FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'ops-100.yaml');
const EDGE_FILE = join(REPO, 'deploy', 'platform', 'observability', 'rules', 'edge-failures.yaml');
const RULE_DIRS = ['rules', 'alerts', 'mimir/rules'];
const OPS_GROUPS = [
  'ops-100-dependencies',
  'ops-100-hygiene',
  'ops-100-field',
  'ops-100-queue-budget',
  'ops-100-legal',
  // F-01-11-s2(OPS-140): 정비·보존 지표 경보 셋. legal 뒤, broker 앞에 둔다(계획 §3.5)
  'ops-100-maintenance',
  'ops-100-broker',
  'ops-100-payment-consumers',
  'ops-100-transferred',
  // W2-ALERTS(OPS-100·LCH-240 꼬리): 조사 수집·적재 경보 넷. 맨 끝에 둔다
  'ops-100-investigation',
];
/** [이름, severity, kind, for, 식에 있어야 하는 조각] (for는 YAML 문자열 그대로) */
const OPS_ALERTS = [
  ['external_dependency_error_ratio_high', 'sev2', 'cause', '5m', ['dependency_requests_total', 'outcome=~"error|timeout"', '> 0.01']],
  ['payment_pg_throttled_first', 'sev2', 'cause', '0m', ['pg_throttled_total{first="true"}', '> 0']],
  ['cdn_quota_utilization_high', 'sev3', 'cause', '10m', ['cdn_quota_utilization_ratio', '> 0.8']],
  ['node_clock_offset_high', 'sev2', 'hygiene', '5m', ['abs(node_timex_offset_seconds)', '> 0.02']],
  ['cross_region_backup_stale', 'sev2', 'hygiene', '5m', ['backup_cross_region_last_success_timestamp_seconds', '> 26 * 3600']],
  ['clickhouse_backup_stale', 'sev3', 'hygiene', '5m', ['backup_last_success_timestamp_seconds{store="clickhouse"}', '> 26 * 3600']],
  ['certificate_renewal_overdue', 'sev3', 'hygiene', '5m', ['certificate_renewal_overdue == 1', '(certificate_expiry_timestamp_seconds - time())', '>= ']],
  ['certificate_expiry_urgent', 'sev2', 'hygiene', '5m', ['certificate_renewal_overdue == 1', '(certificate_expiry_timestamp_seconds - time())', '< ']],
  // 스캐너 동기화 지연·중복 입장 급증은 ticket-svc가 관제 경보로 바로 보낸다. 여기는 입장 마감과 입장 키 알림의 밀림이다(offline-gate §7.4·§10.1)
  ['ticket_entry_close_unsynced', 'sev3', 'hygiene', '0m', ['ticket_entry_close_unsynced_oldest_seconds', '> 1800']],
  ['ticket_scanner_unreported_case_unsent', 'sev3', 'hygiene', '0m', ['ticket_scanner_unreported_case_oldest_seconds', '> 1800']],
  ['ticket_entry_close_ends_unknown', 'sev3', 'hygiene', '1h', ['ticket_entry_close_skipped_total{reason="ends_unknown"}', 'increase(', '> 0']],
  ['ticket_device_key_notice_stale', 'sev3', 'hygiene', '0m', ['ticket_device_key_notice_oldest_seconds', '> 300']],
  ['queue_admit_before_turn', 'sev1', 'invariant', '0m', ['queue_admit_before_turn_total', '> 0']],
  ['admission_budget_reduction_executed', 'sev2', 'control', '0m', ['admission_target_decrease_total{reason="budget_50"}', '> 0']],
  ['security_incident_duty_due_soon', 'sev2', 'legal', '1m', ['security_incident_duty_due_seconds{duty=~"breach_report|additional_facts_report"}', '< 7200', 'personal_data_subject_notice|leak_report|leak_possible_notice', '< 43200']],
  ['security_incident_duty_breached', 'sev2', 'legal', '0m', ['security_incident_duty_breached_total', '> 0']],
  // F-01-11-s2(OPS-140): 정비·보존 지표 경보 셋(docs/observability.md §5 '정비 잡이 날마다 돌고…')
  ['maintenance_retention_incomplete', 'sev3', 'hygiene', '2h', ['maintenance_retention_incomplete == 1']],
  ['maintenance_retention_overdue', 'sev2', 'legal', '5m', ['maintenance_retention_overdue_seconds', 'table!="ops_alert_record"', '> 5 * 24 * 3600']],
  // F-01-11-close(F011C ③): 경보 기록 표는 법정 보존이 아니라 13개월 위생 보존이라 legal 규칙에서 빼고 sev3·hygiene으로 따로 본다
  ['ops_alert_record_retention_overdue', 'sev3', 'hygiene', '5m', ['maintenance_retention_overdue_seconds{table="ops_alert_record"}', '> 5 * 24 * 3600']],
  ['maintenance_partitions_ahead_low', 'sev2', 'hygiene', '10m', ['partitions_ahead', '< 2']],
  // ADR-0588: 정비가 옮긴 뒤에도 기본 파티션에 남은 행
  ['maintenance_partition_default_rows', 'sev3', 'hygiene', '10m', ['partition_default_rows', '> 0']],
  // F-01-11-s3(OPS-140): 정비 일의 침묵(stale·실패·absent) 다섯. stale은 리더 join으로 옛 복제의 series를 거른다
  ['maintenance_task_stale', 'sev2', 'hygiene', '5m', ['maintenance_task_last_success_timestamp_seconds', 'and on(instance, service)', 'outbox_relay_is_leader == 1', '> 26 * 3600']],
  ['maintenance_task_failures', 'sev3', 'hygiene', '0m', ['increase(maintenance_task_failures_total[1h])', '> 0']],
  ['maintenance_retention_incomplete_absent', 'sev2', 'hygiene', '26h', ['absent(maintenance_retention_incomplete{service="payment-svc"})']],
  ['maintenance_retention_overdue_absent', 'sev2', 'hygiene', '26h', ['absent(maintenance_retention_overdue_seconds{service="payment-svc"})', 'absent(maintenance_retention_overdue_seconds{service="core-svc"})']],
  ['maintenance_partitions_ahead_absent', 'sev2', 'hygiene', '26h', ['absent(partitions_ahead{service="core-svc"})']],
  ['msk_offline_partitions_trade_control', 'sev1', 'cause', '1m', ['aws_kafka_offline_partitions_count_average{cluster=~"trade|control"}', '> 0']],
  ['msk_offline_partitions_telemetry', 'sev2', 'cause', '1m', ['aws_kafka_offline_partitions_count_average{cluster="telemetry"}', '> 0']],
  ['msk_under_min_isr_trade_control', 'sev2', 'cause', '1m', ['aws_kafka_under_min_isr_partition_count_average{cluster=~"trade|control"}', '> 0']],
  ['msk_under_min_isr_telemetry', 'sev3', 'cause', '1m', ['aws_kafka_under_min_isr_partition_count_average{cluster="telemetry"}', '> 0']],
  ['msk_under_replicated_partitions', 'sev3', 'cause', '10m', ['aws_kafka_under_replicated_partitions_average', '> 0']],
  ['msk_disk_used_warning', 'sev3', 'cause', '10m', ['aws_kafka_kafka_data_logs_disk_used_average', '> 70']],
  ['msk_disk_used_high', 'sev2', 'cause', '5m', ['aws_kafka_kafka_data_logs_disk_used_average', '> 85']],
  ['payment_result_pull_used', 'sev3', 'cause', '0m', ['payment_result_pulled_total', '> 0']],
  ['payment_result_pull_failed', 'sev2', 'cause', '1m', ['payment_result_pull_failures_total', '> 0']],
  ['consumer_held_events_trade', 'sev2', 'cause', '1m', ['consumer_held_events{topic=~"trade\\\\.payments|trade\\\\.orders"}', '> 0']],
  ['consumer_held_events_other', 'sev3', 'cause', '1m', ['consumer_held_events{topic!~"trade\\\\.payments|trade\\\\.orders"}', '> 0']],
  ['evidence_collection_failed', 'sev3', 'hygiene', '0m', ['evidence_collections_total{result="failed"}', '> 1']],
  ['evidence_webhook_rejected_high', 'sev3', 'security', '0m', ['evidence_webhook_rejected_total', '>= 5']],
  ['rt_degraded', 'sev3', 'hygiene', '0m', ['rt_degraded == 1']],
  ['rt_trade_gap_events', 'sev3', 'hygiene', '0m', ['rt_trade_gap_events > 0']],
  ['otelcol_exporter_send_failed', 'sev3', 'hygiene', '5m', ['otelcol_exporter_send_failed_', '> 0']],
  ['otelcol_exporter_queue_high', 'sev3', 'hygiene', '5m', ['otelcol_exporter_queue_size', 'otelcol_exporter_queue_capacity', '> 0.8']],
  ['otelcol_receiver_refused', 'sev3', 'hygiene', '5m', ['otelcol_receiver_refused_', '> 0']],
  ['otelcol_intake_zero', 'sev3', 'hygiene', '5m', ['tempo_distributor_bytes_received_total', 'loki_distributor_bytes_received_total', '== 0']],
  ['otelcol_tail_sampling_dropped_early', 'sev3', 'hygiene', '5m', ['otelcol_processor_tail_sampling_sampling_trace_dropped_too_early', '> 0']],
  ['inv_ref_missing_rising', 'sev3', 'cause', '5m', ['sum by (service)', 'inv_ref_missing_total', 'KMS_ERROR', 'THROTTLED', 'NO_KEY', '> 0']],
  ['kms_request_quota_utilization_high', 'sev3', 'cause', '5m', ['max(kms_request_quota_utilization_ratio)', '> 0.7']],
  ['inv_ingest_lag_high', 'sev3', 'hygiene', '0m', ['max by (topic)', 'inv_ingest_lag_seconds', '> 300', 'admission_target']],
  // F-04-10-partition(LCH-240): 같은 지표를 (topic, partition)으로 나눠 10분 넘게 밀린 파티션을 지목한다
  ['inv_ingest_lag_partition_high', 'sev3', 'hygiene', '10m', ['max by (topic, partition)', 'inv_ingest_lag_seconds', '> 300', 'admission_target']],
  ['inv_event_date_missing_rising', 'sev3', 'hygiene', '5m', ['sum(rate(inv_event_date_missing_total[5m]))', '> 0']],
];

function opsGroups() {
  assert.ok(existsSync(OPS_FILE), '경보 규칙 파일이 없다: deploy/platform/observability/alerts/ops-100.yaml');
  const docs = parseAllDocuments(readFileSync(OPS_FILE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'ops-100');
  assert.equal(pr.metadata.namespace, 'observability');
  return pr.spec.groups ?? [];
}

test('V-T52 ⑪ OPS-100 규칙은 묶음 열·평가 30초·경보 48개이고 이름이 다른 규칙 파일과 겹치지 않는다', () => {
  const groups = opsGroups();
  assert.deepEqual(groups.map((g) => g.name), OPS_GROUPS, '묶음 이름·차례');
  for (const g of groups) assert.equal(String(g.interval), '30s', `${g.name}: 평가 간격`);
  const all = groups.flatMap((g) => g.rules ?? []);
  const alerts = all.filter((r) => r.alert);
  assert.deepEqual(
    alerts.map((r) => r.alert).sort(),
    OPS_ALERTS.map(([n]) => n).sort(),
    '경보 이름 집합',
  );
  // 다른 규칙 파일(rules/·alerts/·mimir/rules/)과 이름이 겹치지 않는다
  const elsewhere = new Set();
  for (const dir of RULE_DIRS) {
    const abs = join(REPO, 'deploy', 'platform', 'observability', dir);
    if (dir === 'alerts' || !existsSync(abs)) continue;
    for (const f of readdirSync(abs).filter((x) => /\.ya?ml$/.test(x))) {
      for (const d of parseAllDocuments(readFileSync(join(abs, f), 'utf8')).map((x) => x.toJS()).filter(Boolean)) {
        for (const g of d?.spec?.groups ?? d?.groups ?? []) for (const r of g.rules ?? []) if (r.alert) elsewhere.add(r.alert);
      }
    }
  }
  for (const [name] of OPS_ALERTS) assert.ok(!elsewhere.has(name), `${name}이 다른 규칙 파일에도 있다`);
});

test('V-T52 ⑪ OPS-100 경보마다 정본의 severity·kind·for·임계와 주석이 있다', () => {
  const alerts = opsGroups().flatMap((g) => g.rules ?? []).filter((r) => r.alert);
  const by = (name) => {
    const hits = alerts.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  for (const [name, severity, kind, forValue, pieces] of OPS_ALERTS) {
    const r = by(name);
    assert.equal(r.labels?.severity, severity, `${name}: severity`);
    assert.equal(r.labels?.kind, kind, `${name}: kind`);
    assert.equal(String(r.for), forValue, `${name}: for`);
    for (const piece of pieces) assert.ok(String(r.expr).includes(piece), `${name}: 식에 '${piece}'가 없다: ${r.expr}`);
    for (const key of ['summary', 'runbook_url', 'dashboard_url']) {
      assert.ok(typeof r.annotations?.[key] === 'string' && r.annotations[key].trim() !== '', `${name}: 주석 ${key}`);
    }
    assert.match(r.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\//, `${name}: runbook_url`);
    assert.match(r.annotations.dashboard_url, /^\/d\/peaket-/, `${name}: dashboard_url`);
  }
  // 목록 밖 라벨·사람 식별값이 없다(허용: severity·kind·dependency·pg·event_id)
  for (const r of alerts) {
    for (const k of Object.keys(r.labels ?? {})) {
      assert.ok(['severity', 'kind', 'dependency', 'pg', 'event_id'].includes(k), `${r.alert}: 라벨 ${k}`);
    }
  }
  assert.doesNotMatch(readFileSync(OPS_FILE, 'utf8'), /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

test('OPS-140-S2-A4 정비 경보 셋은 정본 이름·라벨·for를 쓰고 주석에는 $labels.service만 쓴다($labels.table 없음)', () => {
  const alerts = opsGroups().flatMap((g) => g.rules ?? []).filter((r) => r.alert);
  const by = (name) => {
    const hits = alerts.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  const want = [
    ['maintenance_retention_incomplete', 'sev3', 'hygiene', '2h', 'maintenance_retention_incomplete == 1'],
    // F011C ③: 경보 기록 표는 13개월 위생 보존이라 법정 지연(legal) 규칙에서 뺀다(table!="ops_alert_record")
    ['maintenance_retention_overdue', 'sev2', 'legal', '5m', 'maintenance_retention_overdue_seconds{table!="ops_alert_record"} > 5 * 24 * 3600'],
    ['maintenance_partitions_ahead_low', 'sev2', 'hygiene', '10m', 'partitions_ahead < 2'],
    ['maintenance_partition_default_rows', 'sev3', 'hygiene', '10m', 'partition_default_rows > 0'],
  ];
  for (const [name, severity, kind, forValue, expr] of want) {
    const r = by(name);
    assert.equal(r.labels?.severity, severity, `${name}: severity`);
    assert.equal(r.labels?.kind, kind, `${name}: kind`);
    assert.deepEqual(Object.keys(r.labels ?? {}).sort(), ['kind', 'severity'], `${name}: 경보 라벨 키`);
    assert.equal(String(r.for), forValue, `${name}: for`);
    assert.equal(String(r.expr).trim(), expr, `${name}: 식`);
    // 표 이름은 원천 지표 라벨로 경보 인스턴스에 실리지만, 정본 §8 허용 라벨 밖이라 주석 틀에는 쓰지 않는다(계획 §3.4·§3.5)
    for (const [key, value] of Object.entries(r.annotations ?? {})) {
      assert.doesNotMatch(String(value), /\$labels\.table\b/, `${name}: 주석 ${key}가 $labels.table을 쓴다`);
      const refs = [...String(value).matchAll(/(?:\$labels|\.Labels)\.([A-Za-z_]\w*)/g)].map((m) => m[1]);
      for (const label of refs) assert.equal(label, 'service', `${name}: 주석 ${key}가 $labels.${label}을 쓴다`);
    }
    assert.match(r.annotations?.summary ?? '', /\$labels\.service\b/, `${name}: summary가 $labels.service를 쓰지 않는다`);
  }
});

test('OPS-140-S3-A4 정비 stale·실패·absent 경보 다섯은 계획의 이름·라벨·for·식을 쓰고 주석에 $labels.table·task·instance가 없다', () => {
  const groups = opsGroups();
  const maintenance = groups.find((g) => g.name === 'ops-100-maintenance');
  assert.ok(maintenance, '묶음 ops-100-maintenance이 없다');
  assert.equal(String(maintenance.interval), '30s', 'ops-100-maintenance: 평가 간격');
  assert.deepEqual(
    (maintenance.rules ?? []).map((r) => r.alert),
    [
      'maintenance_retention_incomplete',
      'maintenance_retention_overdue',
      'ops_alert_record_retention_overdue',
      'maintenance_partitions_ahead_low',
      'maintenance_partition_default_rows',
      'maintenance_task_stale',
      'maintenance_task_failures',
      'maintenance_retention_incomplete_absent',
      'maintenance_retention_overdue_absent',
      'maintenance_partitions_ahead_absent',
    ],
    'ops-100-maintenance: 경보 이름·차례(S2 셋, F011C 새 규칙 하나, S3 다섯)',
  );
  const alerts = groups.flatMap((g) => g.rules ?? []).filter((r) => r.alert);
  assert.equal(alerts.length, 51, '경보 수');
  const by = (name) => {
    const hits = alerts.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  // 식은 줄바꿈·들여쓰기를 하나의 빈칸으로 접어 계획 §3.1~§3.3과 그대로 견준다
  const squashed = (r) => String(r.expr).replace(/\s+/g, ' ').trim();
  const want = [
    [
      'maintenance_task_stale',
      'sev2',
      'hygiene',
      '5m',
      'time() - ( maintenance_task_last_success_timestamp_seconds and on(instance, service) (outbox_relay_is_leader == 1) ) > 26 * 3600',
    ],
    ['maintenance_task_failures', 'sev3', 'hygiene', '0m', 'increase(maintenance_task_failures_total[1h]) > 0'],
    ['maintenance_retention_incomplete_absent', 'sev2', 'hygiene', '26h', 'absent(maintenance_retention_incomplete{service="payment-svc"})'],
    [
      'maintenance_retention_overdue_absent',
      'sev2',
      'hygiene',
      '26h',
      'absent(maintenance_retention_overdue_seconds{service="payment-svc"}) or absent(maintenance_retention_overdue_seconds{service="core-svc"})',
    ],
    ['maintenance_partitions_ahead_absent', 'sev2', 'hygiene', '26h', 'absent(partitions_ahead{service="core-svc"})'],
  ];
  for (const [name, severity, kind, forValue, expr] of want) {
    const r = by(name);
    assert.equal(r.labels?.severity, severity, `${name}: severity`);
    assert.equal(r.labels?.kind, kind, `${name}: kind`);
    assert.deepEqual(Object.keys(r.labels ?? {}).sort(), ['kind', 'severity'], `${name}: 경보 라벨 키`);
    assert.equal(String(r.for), forValue, `${name}: for`);
    assert.equal(squashed(r), expr, `${name}: 식`);
    // by/without은 §8 허용 라벨 밖(task·table)을 읽을 수 있어 쓰지 않는다. stale의 리더 join은 on(…)이다(계획 §3.4)
    assert.doesNotMatch(String(r.expr), /\b(by|without)\s*\(/, `${name}: by/without을 썼다`);
    for (const key of ['summary', 'runbook_url', 'dashboard_url']) {
      assert.ok(String(r.annotations?.[key] ?? '').trim() !== '', `${name}: 주석 ${key}`);
    }
    assert.match(r.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\/data\.md#/, `${name}: runbook_url`);
    assert.equal(r.annotations.dashboard_url, '/d/peaket-observability-pipeline', `${name}: dashboard_url`);
    // 원천 라벨 task·table·instance는 경보 인스턴스에 실려 오지만 주석 틀은 service만 읽는다(계획 §3.4)
    for (const [key, value] of Object.entries(r.annotations ?? {})) {
      assert.doesNotMatch(String(value), /\$labels\.(table|task|instance)\b/, `${name}: 주석 ${key}가 허용 밖 라벨을 읽는다`);
      const refs = [...String(value).matchAll(/(?:\$labels|\.Labels)\.([A-Za-z_]\w*)/g)].map((m) => m[1]);
      for (const label of refs) assert.equal(label, 'service', `${name}: 주석 ${key}가 $labels.${label}을 쓴다`);
    }
    assert.match(r.annotations?.summary ?? '', /\$labels\.service\b/, `${name}: summary가 $labels.service를 쓰지 않는다`);
  }
  // stale은 지금 리더의 series만 남긴다. join이 없으면 옛 복제의 낡은 lastSuccess가 26시간 뒤에 거짓으로 운다
  const stale = by('maintenance_task_stale');
  assert.match(String(stale.expr), /outbox_relay_is_leader/, 'stale 식에 리더 지표가 없다');
  assert.match(String(stale.expr), /on\(instance, service\)/, 'stale 식에 on(instance, service) join이 없다');
  assert.doesNotMatch(readFileSync(OPS_FILE, 'utf8'), /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

// ---------------------------------------------------------------------------
// F011C ③ 경보 기록 표 13개월 보존의 지연 경보(F-01-11-close 계획 §3.1·§4).
// 정본: docs/data.md ops_alert_record(received_at 13개월 뒤 정비 시간에 지운다), docs/observability.md §5 '정비 잡이 날마다 돌고…'.
// 기존 maintenance_retention_overdue(legal, 5일)에서 이 표를 빼고, ops_alert_record_retention_overdue(sev3·hygiene, 5일)를 더한다.
// ---------------------------------------------------------------------------
test('F011C ③ ops_alert_record 지우기 지연은 sev3·hygiene·5m이고 기존 legal 지연 규칙은 이 표를 뺐다', () => {
  const groups = opsGroups();
  const maintenance = groups.find((g) => g.name === 'ops-100-maintenance');
  assert.ok(maintenance, '묶음 ops-100-maintenance이 없다');
  const alerts = maintenance.rules ?? [];
  const by = (name) => {
    const hits = alerts.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  const squashed = (r) => String(r.expr).replace(/\s+/g, ' ').trim();
  const legal = by('maintenance_retention_overdue');
  assert.equal(String(legal.expr).replace(/\s+/g, ''), 'maintenance_retention_overdue_seconds{table!="ops_alert_record"}>5*24*3600', '법정 지연 규칙에서 경보 기록 표를 뺀다');
  const own = by('ops_alert_record_retention_overdue');
  assert.deepEqual(own.labels, { severity: 'sev3', kind: 'hygiene' }, '라벨');
  assert.equal(String(own.for), '5m', 'for');
  assert.equal(squashed(own), 'maintenance_retention_overdue_seconds{table="ops_alert_record"} > 5 * 24 * 3600', '식');
  for (const key of ['summary', 'runbook_url', 'dashboard_url']) assert.ok(String(own.annotations?.[key] ?? '').trim() !== '', `주석 ${key}`);
  assert.match(own.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\//);
  // 표 이름은 원천 지표 라벨로 실리지만 주석 틀은 service만 읽는다(정본 §8 허용 라벨)
  for (const [key, value] of Object.entries(own.annotations ?? {})) {
    assert.doesNotMatch(String(value), /\$labels\.table\b/, `주석 ${key}가 $labels.table을 쓴다`);
    const refs = [...String(value).matchAll(/(?:\$labels|\.Labels)\.([A-Za-z_]\w*)/g)].map((m) => m[1]);
    for (const label of refs) assert.equal(label, 'service', `주석 ${key}가 $labels.${label}을 쓴다`);
  }
  assert.match(own.annotations.summary, /\$labels\.service\b/);
});

// ---------------------------------------------------------------------------
// V-T52 ⑪ 엣지 502·504 몫 규칙(rules/edge-failures.yaml)의 정적 시험.
// 정본: docs/observability.md §4 '엣지에서 끝난 실패' ①~④, §5 '경보 규칙 검사'의 이용자 식별값 허용 목록.
// distribution(CloudFront 배포 이름, queue·api)은 허용 목록에 있어 1분 묶음이 `sum by (distribution)`으로 배포별로 모은다(ADR-0403 결정 3).
// 그 밖의 by/without과 라벨은 쓰지 않는다.
// 합성 시계열 시험은 test/edge-failures.test.yaml·test/edge-budget.test.yaml이 맡는다.
// ---------------------------------------------------------------------------
function edgeGroups() {
  assert.ok(existsSync(EDGE_FILE), '엣지 규칙 파일이 없다: deploy/platform/observability/rules/edge-failures.yaml');
  const docs = parseAllDocuments(readFileSync(EDGE_FILE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'edge-failures');
  assert.equal(pr.metadata.namespace, 'observability');
  return pr.spec.groups ?? [];
}

test('V-T52 ⑪ 엣지 502·504 기록 규칙은 1분·5분 묶음과 여정 셋을 갖고 by는 1분 묶음의 배포별 합에만 쓴다', () => {
  const groups = edgeGroups();
  assert.deepEqual(
    groups.map((g) => [g.name, String(g.interval)]),
    [
      ['cloudfront-edge-1m', '1m'],
      ['cloudfront-edge-5m', '5m'],
    ],
    '엣지 규칙 묶음 이름·평가 간격',
  );
  const records = groups.flatMap((g) => g.rules ?? []);
  assert.ok(records.every((r) => r.record !== undefined && r.alert === undefined), '엣지 규칙 파일은 기록 규칙만 둔다');
  assert.deepEqual(
    records.map((r) => r.record).sort(),
    [
      'agg5m:slo_edge_errors:increase5m',
      'agg5m:slo_edge_errors:increase5m',
      'agg5m:slo_edge_errors:increase5m',
      'agg5m:slo_edge_requests:increase5m',
      'peaket:cloudfront_502_504:count1m',
      'peaket:edge_failures:increase5m',
      'peaket:edge_share_hold:ratio5m',
      'peaket:edge_share_payment_accept:ratio5m',
      'peaket:edge_share_queue_entry:ratio5m',
      'peaket:gateway_502_504:count1m',
    ],
    '엣지 기록 규칙 이름 집합',
  );
  // 5분 묶음의 여정 라벨만 세 가지이고, 라벨은 journey만 붙인다
  const journeys = records.filter((r) => r.labels?.journey).map((r) => r.labels.journey).sort();
  assert.deepEqual(journeys, ['hold', 'payment_accept', 'queue_entry'], '엣지 몫을 나누는 여정 셋');
  const oneMinute = new Set((groups.find((g) => g.name === 'cloudfront-edge-1m')?.rules ?? []).map((r) => r.record));
  for (const r of records) {
    for (const k of Object.keys(r.labels ?? {})) assert.equal(k, 'journey', `${r.record}: 라벨 ${k}`);
    const groupings = [...String(r.expr).matchAll(/\b(by|without)\s*\(([^)]*)\)/g)].map((m) => `${m[1]} (${m[2].trim()})`);
    if (oneMinute.has(r.record)) {
      // 원천 이름표(YACE·파드·클러스터)가 달라도 더하고 뺄 수 있게 배포별로 모은다(ADR-0403 결정 3)
      assert.ok(groupings.length >= 1, `${r.record}: 배포별 합이 없다`);
      for (const g of groupings) assert.equal(g, 'by (distribution)', `${r.record}: 배포별 합 밖의 묶기 ${g}`);
    } else {
      assert.deepEqual(groupings, [], `${r.record}: 5분 묶음은 by/without을 쓰지 않는다`);
    }
    assert.doesNotMatch(String(r.expr), /histogram_quantile/, `${r.record}: 히스토그램 분위수를 쓰지 않는다`);
  }
  const all = records.map((r) => String(r.expr)).join('\n');
  for (const want of ['aws_cloudfront_requests_sum', 'aws_cloudfront_502_error_rate_average', 'aws_cloudfront_504_error_rate_average', '/ 100', 'offset 5m', 'clamp_min', 'sum_over_time', 'agg5m:slo_edge_errors:increase5m']) {
    assert.ok(all.includes(want), `엣지 규칙 식에 '${want}'가 없다`);
  }
  assert.doesNotMatch(readFileSync(EDGE_FILE, 'utf8'), /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

// ---------------------------------------------------------------------------
// V-T52 ⑪ W2-ALERTS(OPS-100·LCH-240 꼬리): 조사 수집·적재 경보 다섯의 정적 시험.
// 정본: docs/observability.md §5 '부정 예매 조사 수집 신호', docs/features/forensic-replay.md 운영 확인 표, docs/review/plans/W2-ALERTS.md §1·§2.
// 합성 시계열 시험은 test/ops-100.test.yaml(V-T52 ⑫-1·⑫-2·⑫-5, ⑬)과 test/ops-100-deployed.test.yaml(⑫-3·⑫-4)이 맡는다.
// ---------------------------------------------------------------------------
const DEPLOYED_FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'ops-100-deployed.yaml');
const NEW_ALERTS = ['inv_ref_missing_rising', 'kms_request_quota_utilization_high', 'inv_ingest_lag_high', 'inv_ingest_lag_partition_high', 'inv_event_date_missing_rising'];
/** 경보 라벨에 새면 안 되는 원천 라벨(alert-check의 허용 라벨 밖). topic은 inv_ingest_lag_high에만 허용한다(ADR-0440) */
const LEAKY = ['label', 'reason', 'pod', 'namespace', 'instance', 'job'];

function deployedRule() {
  assert.ok(existsSync(DEPLOYED_FILE), '경보 규칙 파일이 없다: deploy/platform/observability/alerts/ops-100-deployed.yaml');
  const text = readFileSync(DEPLOYED_FILE, 'utf8');
  const docs = parseAllDocuments(text).map((d) => d.toJS()).filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'ops-100-deployed');
  assert.equal(pr.metadata.namespace, 'observability');
  return { text, groups: pr.spec.groups ?? [] };
}

test('V-T52 ⑪ ops-100-deployed.yaml은 묶음 하나·평가 30초·경보 하나(payment_method_ref_no_key SEV2)이고 머리 주석이 local·ci·demo에 싣지 않는다고 적는다', () => {
  const { text, groups } = deployedRule();
  assert.equal(groups.length, 1, '규칙 묶음 하나');
  assert.equal(groups[0].name, 'ops-100-deployed');
  assert.equal(String(groups[0].interval), '30s');
  const rules = groups[0].rules ?? [];
  assert.deepEqual(rules.map((r) => r.alert), ['payment_method_ref_no_key']);
  const r = rules[0];
  assert.equal(r.labels?.severity, 'sev2');
  assert.equal(r.labels?.kind, 'cause');
  assert.equal(r.labels?.dependency, 'kms');
  assert.equal(String(r.for), '0m');
  for (const piece of ['sum by (service)', 'increase(', 'inv_ref_missing_total', 'service="payment-svc"', 'label="pay"', 'reason="NO_KEY"', '> 0']) {
    assert.ok(String(r.expr).includes(piece), `식에 '${piece}'가 없다: ${r.expr}`);
  }
  for (const key of ['summary', 'runbook_url', 'dashboard_url']) assert.ok(String(r.annotations?.[key] ?? '').trim() !== '', `주석 ${key}`);
  assert.match(r.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\//);
  assert.equal(r.annotations.dashboard_url, '/d/peaket-svc-payment-svc');
  // 머리 주석(첫 PrometheusRule 줄 앞)이 운영·스테이징만 싣는다는 것과 local·ci·demo에 싣지 않는다는 것을 적는다
  const head = text.split('apiVersion:')[0];
  for (const want of ['운영', '스테이징']) assert.ok(head.includes(want), `머리 주석에 '${want}'가 없다`);
  assert.match(head, /local[·,\s]+ci[·,\s]+demo[^\n]*싣지/, '머리 주석이 local·ci·demo에는 싣지 않는다고 적지 않는다');
  // 다른 규칙 파일과 경보 이름이 겹치지 않는다
  const dup = opsGroups().flatMap((g) => g.rules ?? []).some((x) => x.alert === 'payment_method_ref_no_key');
  assert.ok(!dup, 'payment_method_ref_no_key가 ops-100.yaml에도 있다(운영 전용 파일에만 둔다)');
  assert.doesNotMatch(text, /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

test('V-T52 ⑪ 조사 수집·적재 경보 여섯은 원천 라벨을 labels에 옮기지 않고 topic·partition을 적재 지연 경보의 by 절에만 쓴다', () => {
  const investigation = opsGroups().find((g) => g.name === 'ops-100-investigation');
  assert.ok(investigation, '묶음 ops-100-investigation이 없다');
  assert.deepEqual((investigation.rules ?? []).map((r) => r.alert), NEW_ALERTS, '묶음의 경보 이름·차례');
  const rules = [...(investigation.rules ?? []), ...deployedRule().groups.flatMap((g) => g.rules ?? [])];
  assert.equal(rules.length, 6);
  for (const r of rules) {
    // 라벨 키: severity·kind(+ KMS 의존이면 dependency)뿐. topic·partition은 labels에 적지 않고 식이 낸 라벨을 그대로 쓴다
    const keys = Object.keys(r.labels ?? {}).sort();
    const want = ['inv_ingest_lag_high', 'inv_ingest_lag_partition_high', 'inv_event_date_missing_rising'].includes(r.alert) ? ['kind', 'severity'] : ['dependency', 'kind', 'severity'];
    assert.deepEqual(keys, want, `${r.alert}: 경보 라벨 키`);
    for (const m of String(r.expr).matchAll(/\b(?:by|without)\s*\(([^)]*)\)/g)) {
      for (const k of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
        // topic은 적재 지연 경보 둘에만, partition은 파티션 경보에만 허용한다
        if (k === 'topic') assert.ok(['inv_ingest_lag_high', 'inv_ingest_lag_partition_high'].includes(r.alert), `${r.alert}: topic은 적재 지연 경보 둘에만 쓴다`);
        else if (k === 'partition') assert.equal(r.alert, 'inv_ingest_lag_partition_high', `${r.alert}: partition은 파티션 적재 지연 경보에만 쓴다`);
        else assert.ok(!LEAKY.includes(k), `${r.alert}: by/without에 허용 밖 라벨 ${k}`);
      }
    }
  }
  // 토픽별 경보다(ADR-0440): max by (topic)이 토픽마다 하나를 남기고, 알려진 토픽 목록 거르개는 두지 않는다
  const lag = rules.find((r) => r.alert === 'inv_ingest_lag_high');
  assert.match(String(lag.expr), /\bmax\s+by\s*\(\s*topic\s*\)\s*\(\s*inv_ingest_lag_seconds\s*\)/, `적재 지연 경보 식이 max by (topic)이 아니다: ${lag.expr}`);
  assert.doesNotMatch(String(lag.expr), /topic\s*=~/, '적재 지연 경보 식에 알려진 토픽 목록 거르개(topic=~)가 있다');
  for (const key of ['summary', 'description']) {
    assert.match(String(lag.annotations?.[key] ?? ''), /\{\{\s*\$labels\.topic\s*\}\}/, `${key}가 $labels.topic을 읽지 않는다`);
  }
  // 주석: runbook은 정본 문서, 대시보드는 pay NO_KEY만 서비스 대시보드이고 나머지는 관측 파이프라인
  for (const r of rules) {
    for (const key of ['summary', 'runbook_url', 'dashboard_url']) assert.ok(String(r.annotations?.[key] ?? '').trim() !== '', `${r.alert}: 주석 ${key}`);
    assert.match(r.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\//, `${r.alert}: runbook_url`);
    assert.equal(r.annotations.dashboard_url, r.alert === 'payment_method_ref_no_key' ? '/d/peaket-svc-payment-svc' : '/d/peaket-observability-pipeline', `${r.alert}: dashboard_url`);
  }
  // 임계는 정본이 정하지 않은 값(KMS 70%·지속, 날짜 없음 5분)이라 그 경보 주석에 [가정]을 단다
  for (const name of ['kms_request_quota_utilization_high', 'inv_event_date_missing_rising']) {
    const r = rules.find((x) => x.alert === name);
    assert.ok(Object.values(r.annotations ?? {}).some((v) => String(v).includes('[가정]')), `${name}: 주석에 [가정] 표시가 없다`);
  }
});

// ---------------------------------------------------------------------------
// F-04-10-partition(LCH-240): 적재 지연 파티션 경보(F0410P ①).
// 정본: docs/observability.md §5 'OPS-100 규칙과 이름이 없던 지표'·§8 허용 라벨(F-04-10-partition 구현이 partition을 더한다),
// docs/features/forensic-replay.md 운영 확인 표, docs/verification.md V-T52 ⑬. 계획 docs/review/plans/F-04-10-partition.md §3.2.
// 토픽 경보(inv_ingest_lag_high)는 그대로 두고, 같은 지표의 (topic, partition)별 경보를 하나 더한다.
// ---------------------------------------------------------------------------
test('F0410P ①-1 파티션 적재 지연 경보는 sev3·hygiene·10m이고 (topic, partition)마다 300초를 넘으면 지목하며 토픽 경보는 그대로다', () => {
  const investigation = opsGroups().find((g) => g.name === 'ops-100-investigation');
  assert.ok(investigation, '묶음 ops-100-investigation이 없다');
  const rules = investigation.rules ?? [];
  assert.deepEqual(rules.map((r) => r.alert), NEW_ALERTS, '묶음의 경보 이름·차례');
  const by = (name) => {
    const hits = rules.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };

  const partition = by('inv_ingest_lag_partition_high');
  assert.deepEqual(partition.labels, { severity: 'sev3', kind: 'hygiene' }, '라벨은 severity·kind뿐');
  assert.equal(String(partition.for), '10m', '10분 지속');
  assert.equal(
    String(partition.expr).replace(/\s+/g, ' ').trim(),
    'max by (topic, partition) (inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)',
    '식',
  );
  // 오른쪽 회차 존재 조건은 by 없이 on()으로 맞고, 알려진 토픽 목록 거르개는 두지 않는다
  assert.match(String(partition.expr), /and on\(\) \(count\(admission_target\) > 0\)\s*$/, '회차 존재 조건');
  assert.doesNotMatch(String(partition.expr), /\btopic\s*=~/, '알려진 토픽 목록 거르개(topic=~)가 있다');
  // T4(inv-ingest 배포) 전에는 지표가 없으므로 지금 absent()를 더하지 않는다(계획 §3.4, 감독 결정)
  assert.doesNotMatch(String(partition.expr), /\babsent\s*\(/, 'absent()를 썼다');

  // 주석이 두 라벨을 읽고, 10분 지속은 정본 예시를 따른 [가정]임을 밝힌다. 런북·대시보드는 토픽 경보와 같다
  for (const key of ['summary', 'description']) {
    assert.match(String(partition.annotations?.[key] ?? ''), /\{\{\s*\$labels\.topic\s*\}\}/, `${key}가 $labels.topic을 읽지 않는다`);
    assert.match(String(partition.annotations?.[key] ?? ''), /\{\{\s*\$labels\.partition\s*\}\}/, `${key}가 $labels.partition을 읽지 않는다`);
  }
  const description = String(partition.annotations?.description ?? '');
  assert.ok(description.includes('10분'), `설명에 10분 지속이 없다: ${description}`);
  assert.ok(description.includes('[가정]'), `설명에 [가정] 표시가 없다: ${description}`);
  assert.equal(partition.annotations?.runbook_url, 'https://github.com/peaket/peaket/blob/develop/docs/features/forensic-replay.md', 'runbook_url');
  assert.equal(partition.annotations?.dashboard_url, '/d/peaket-observability-pipeline', 'dashboard_url');

  // 토픽 경보(ADR-0440)의 이름·식·for·주석은 그대로다
  const topic = by('inv_ingest_lag_high');
  assert.deepEqual(topic.labels, { severity: 'sev3', kind: 'hygiene' }, '토픽 경보 라벨');
  assert.equal(String(topic.for), '0m', '토픽 경보 for');
  assert.equal(
    String(topic.expr).replace(/\s+/g, ' ').trim(),
    'max by (topic) (inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)',
    '토픽 경보 식은 그대로다',
  );
  assert.equal(topic.annotations?.summary, '토픽 {{ $labels.topic }}의 조사 저장소 적재가 5분 넘게 밀렸다', '토픽 경보 summary는 그대로다');
});

// ---------------------------------------------------------------------------
// OPS-140 Outbox 경보 규칙(F-01-11-outbox)의 정적 시험.
// 정본: docs/observability.md §5 'Outbox 릴레이·정리 신호'(239~240·486행), ADR-0116, docs/runbooks/RB-39.md.
// 합성 시계열 시험은 deploy/platform/observability/test/outbox.test.yaml이 맡는다.
// ---------------------------------------------------------------------------
const OUTBOX_FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'outbox.yaml');
/** [이름, severity, kind, for, 식에 있어야 하는 조각, dependency 여부] */
const OUTBOX_ALERTS = [
  ['outbox_relay_lag_high', 'sev2', 'cause', '1m', ['max by (service)', 'outbox_relay_lag_seconds', '> 5'], true],
  ['outbox_relay_no_leader', 'sev2', 'cause', '1m', ['sum by (service)', 'outbox_relay_is_leader', 'absent(', 'label_replace('], true],
  ['outbox_partitions_ahead_low', 'sev2', 'hygiene', '0m', ['min by (service)', 'outbox_partitions_ahead_days', '< 3'], false],
  ['outbox_partitions_overdue', 'sev2', 'hygiene', '0m', ['max by (service)', 'outbox_partitions_overdue', '> 0'], false],
];

function outboxRules() {
  assert.ok(existsSync(OUTBOX_FILE), '경보 규칙 파일이 없다: deploy/platform/observability/alerts/outbox.yaml');
  const docs = parseAllDocuments(readFileSync(OUTBOX_FILE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'outbox');
  assert.equal(pr.metadata.namespace, 'observability');
  const groups = pr.spec.groups ?? [];
  assert.equal(groups.length, 1, '규칙 묶음 하나');
  assert.equal(groups[0].name, 'outbox');
  assert.equal(String(groups[0].interval), '30s');
  return groups[0].rules ?? [];
}

test('OPS-140 Outbox 경보 넷은 정본의 임계·for·severity·kind·주석을 갖고 다른 규칙 파일과 이름이 겹치지 않는다', () => {
  const rules = outboxRules();
  assert.deepEqual(rules.map((r) => r.alert), OUTBOX_ALERTS.map(([n]) => n), '경보 이름·차례');
  for (const [name, severity, kind, forValue, pieces, hasDependency] of OUTBOX_ALERTS) {
    const r = rules.find((x) => x.alert === name);
    assert.ok(r, `${name}이 없다`);
    assert.equal(r.labels?.severity, severity, `${name}: severity`);
    assert.equal(r.labels?.kind, kind, `${name}: kind`);
    assert.equal(String(r.for), forValue, `${name}: for`);
    if (hasDependency) assert.equal(r.labels?.dependency, 'outbox-relay', `${name}: dependency`);
    if (!hasDependency) assert.equal(r.labels?.dependency, undefined, `${name}: dependency 없음`);
    for (const piece of pieces) assert.ok(String(r.expr).includes(piece), `${name}: 식에 '${piece}'가 없다: ${r.expr}`);
    for (const key of ['summary', 'runbook_url', 'dashboard_url']) {
      assert.ok(typeof r.annotations?.[key] === 'string' && r.annotations[key].trim() !== '', `${name}: 주석 ${key}`);
    }
    assert.match(r.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\/runbooks\/RB-39\.md$/, `${name}: runbook_url`);
    assert.equal(r.annotations.dashboard_url, '/d/peaket-observability-pipeline', `${name}: dashboard_url`);
  }
  // 다른 규칙 묶음과 경보 이름이 겹치지 않는다(같은 파일은 뺀다)
  for (const dir of RULE_DIRS) {
    const abs = join(REPO, 'deploy', 'platform', 'observability', dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).filter((x) => /\.ya?ml$/.test(x))) {
      const full = join(abs, f);
      if (full === OUTBOX_FILE) continue;
      for (const d of parseAllDocuments(readFileSync(full, 'utf8')).map((x) => x.toJS()).filter(Boolean)) {
        for (const g of d?.spec?.groups ?? d?.groups ?? []) {
          for (const r of g.rules ?? []) {
            if (!r.alert) continue;
            assert.ok(!OUTBOX_ALERTS.some(([n]) => n === r.alert), `${r.alert}이 ${dir}/${f}에도 있다`);
          }
        }
      }
    }
  }
  assert.doesNotMatch(readFileSync(OUTBOX_FILE, 'utf8'), /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

test('OPS-140 Outbox 경보 넷의 description은 정본 조건 문구와 RB-39 안내를 적는다', () => {
  const rules = outboxRules();
  const by = (name) => {
    const hits = rules.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  const descOf = (name) => String(by(name).annotations?.description ?? '');
  const summaryOf = (name) => String(by(name).annotations?.summary ?? '');
  // 정본 docs/observability.md §5 'Outbox 릴레이·정리 신호'의 조건을 description이 글로 적는다(TR-03)
  const wantDesc = [
    ['outbox_relay_lag_high', [/5초/, /1분/, /RB-39/]],
    ['outbox_relay_no_leader', [/0인 채/, /1분/, /RB-39/]],
    ['outbox_partitions_ahead_low', [/3\s*(?:\[가정\]\s*)?(?:일\s*)?보다\s*적다/]],
    ['outbox_partitions_overdue', [/0\s*(?:개\s*)?보다\s*크다/, /RB-39/]],
  ];
  for (const [name, patterns] of wantDesc) {
    const desc = descOf(name);
    assert.ok(desc.trim() !== '', `${name}: description이 비었다`);
    for (const p of patterns) assert.match(desc, p, `${name}: description에 ${p}가 없다: ${desc}`);
  }
  // 3일·개 단위는 summary에 있다(정본 조건을 주석만 보고 알 수 있게 한다)
  assert.match(summaryOf('outbox_partitions_ahead_low'), /3일/, `outbox_partitions_ahead_low: summary에 3일이 없다: ${summaryOf('outbox_partitions_ahead_low')}`);
  assert.match(summaryOf('outbox_partitions_overdue'), /\{\{\s*\$value\s*\}\}개/, `outbox_partitions_overdue: summary에 개 단위가 없다: ${summaryOf('outbox_partitions_overdue')}`);
});

// ---------------------------------------------------------------------------
// OPS-140 처리량 급감·자원 누수 경보(F-01-11-s4)의 정적 시험(OPS-140-S4-A1).
// 정본: docs/observability.md §5 '처리량 급감 신호'·'자원 누수 의심 신호'(480~486행), §5 'alert-check'(443~446행), ADR-0070.
// 계획: docs/review/plans/F-01-11-s4.md §4(이름·라벨·for·식 틀)·§5.2. 합성 시계열 시험은 deploy/platform/observability/test/ops-140.test.yaml.
// 식 조각은 공백을 모두 지운 글로 견준다(줄바꿈·띄어쓰기 모양은 구현 몫).
// ---------------------------------------------------------------------------
const OPS140_FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'ops-140.yaml');
const RB33 = 'https://github.com/peaket/peaket/blob/develop/docs/runbooks/RB-33.md';
const RB31 = 'https://github.com/peaket/peaket/blob/develop/docs/runbooks/RB-31.md';
/** 온세일 처리량 급감: [이름, 앞 단계, 뒤 단계, 전이, journey] (정본 §5 482행, ADR-0145 결정 8) */
const OPS140_ONSALE = [
  ['throughput_drop_hold', 'admitted', 'first_hold', 'admitted_to_first_hold', 'hold'],
  ['throughput_drop_payment_accept', 'first_hold', 'payment_accepted', 'first_hold_to_payment_accepted', 'payment_accept'],
];
/** 평시 처리량 급감: [이름, 원천 고르기] (정본 §5 484행, 원천 이름은 계획 §4.1 [가정]) */
const OPS140_OFFPEAK = [
  ['throughput_drop_offpeak_login', 'identity_session_created_total'],
  ['throughput_drop_offpeak_order', 'funnel_stage_total{stage="payment_accepted"}'],
];
/** 자원 누수: [이름, 추세 지표] (정본 §5 486행) */
const OPS140_LEAK = [
  ['resource_leak_memory', 'container_memory_working_set_bytes'],
  ['resource_leak_fds', 'process_open_fds'],
  ['resource_leak_handles', 'nodejs_active_handles_total'],
  ['resource_leak_db_connections', 'db_pool_connections_in_use'],
];
/** F-01-11-close(F011C ⑩): 대형·중형 온세일 윈도우 안에서 같은 추세면 SEV2로 올린 넷(이름 = 기존 이름 + _onsale) */
const OPS140_LEAK_ONSALE = OPS140_LEAK.map(([name]) => `${name}_onsale`);
const OPS140_IMAGE = 'image_admission_verification_error_high';
const squash = (s) => String(s).replace(/\s+/g, '');

function ops140Groups() {
  assert.ok(existsSync(OPS140_FILE), '경보 규칙 파일이 없다: deploy/platform/observability/alerts/ops-140.yaml');
  const docs = parseAllDocuments(readFileSync(OPS140_FILE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'ops-140');
  assert.equal(pr.metadata.namespace, 'observability');
  const groups = pr.spec.groups ?? [];
  // 앞 두 묶음의 차례는 그대로다. F-01-11-s5가 뒤에 위생 묶음 ops-140-hygiene을 더하고, 묶음 셋 전체는 OPS-140-S5-A1 ①이 본다
  assert.deepEqual(groups.slice(0, 2).map((g) => g.name), ['ops-140-flow', 'ops-140-leak'], '앞 묶음 둘과 차례');
  for (const g of groups) assert.equal(String(g.interval), '30s', `${g.name}: interval`);
  return groups;
}

/** 주석 틀이 읽는 $labels 이름들 */
const labelRefs = (r) => Object.values(r.annotations ?? {}).flatMap((v) => [...String(v).matchAll(/(?:\$labels|\.Labels)\.([A-Za-z_]\w*)/g)].map((m) => m[1]));

test('OPS-140-S4-A1 ① ops-140.yaml은 묶음 ops-140-flow·ops-140-leak(30초)과 경보 열둘이고 이름이 다른 규칙 파일과 겹치지 않는다', () => {
  const [flow, leak] = ops140Groups();
  assert.deepEqual((flow.rules ?? []).map((r) => r.alert).sort(), [...OPS140_ONSALE.map(([n]) => n), ...OPS140_OFFPEAK.map(([n]) => n)].sort(), 'flow 경보 이름');
  assert.deepEqual((leak.rules ?? []).map((r) => r.alert).sort(), [...OPS140_LEAK.map(([n]) => n), ...OPS140_LEAK_ONSALE].sort(), 'leak 경보 이름');
  const mine = new Set([...OPS140_ONSALE.map(([n]) => n), ...OPS140_OFFPEAK.map(([n]) => n), ...OPS140_LEAK.map(([n]) => n), ...OPS140_LEAK_ONSALE]);
  for (const dir of RULE_DIRS) {
    const abs = join(REPO, 'deploy', 'platform', 'observability', dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).filter((x) => /\.ya?ml$/.test(x))) {
      const full = join(abs, f);
      if (full === OPS140_FILE) continue;
      for (const d of parseAllDocuments(readFileSync(full, 'utf8')).map((x) => x.toJS()).filter(Boolean)) {
        for (const g of d?.spec?.groups ?? d?.groups ?? []) for (const r of g.rules ?? []) assert.ok(!r.alert || !mine.has(r.alert), `${r.alert}이 ${dir}/${f}에도 있다`);
      }
    }
  }
});

test('OPS-140-S4-A1 ② 온세일 처리량 급감 둘은 sev2·flow·journey와 for 1m이고 식에 앞 단계 분당 100건 넘음·기준선의 절반·기본값 0.8·분자 or가 있다', () => {
  const rules = ops140Groups()[0].rules ?? [];
  for (const [name, a, b, transition, journey] of OPS140_ONSALE) {
    const r = rules.find((x) => x.alert === name);
    assert.ok(r, `${name}이 없다`);
    assert.deepEqual(r.labels, { severity: 'sev2', kind: 'flow', journey }, `${name}: 라벨`);
    assert.equal(String(r.for), '1m', `${name}: for`);
    const e = squash(r.expr);
    const rateA = `rate(funnel_stage_total{stage="${a}"}[5m])`;
    const rateB = `rate(funnel_stage_total{stage="${b}"}[5m])`;
    for (const piece of [
      `sumby(event_id)(${rateB})`,
      // 분자 or: 뒤 단계 시계열이 없으면 앞 단계의 0배로 메운다(G-25)
      `or0*sumby(event_id)(${rateA})`,
      `/sumby(event_id)(${rateA})`,
      // 기준선의 절반(<), ops-svc 복제를 하나로(max), 없으면 기본값 0.8
      `<0.5*(maxby(event_id)(funnel_baseline_ratio{transition="${transition}"})`,
      '+0.8',
      // 앞 단계가 분당 100건 넘게
      `sumby(event_id)(${rateA})*60>100`,
    ]) {
      assert.ok(e.includes(piece), `${name}: 식에 '${piece}'가 없다: ${r.expr}`);
    }
    assert.ok(!/<=0\.5\*/.test(e) && !/>=100/.test(e), `${name}: 경계는 '<'와 '> 100'이다`);
    assert.equal(r.annotations?.runbook_url, RB33, `${name}: runbook_url`);
    assert.equal(r.annotations?.dashboard_url, '/d/peaket-onsale', `${name}: dashboard_url`);
    assert.match(r.annotations?.summary ?? '', /\{\{\s*\$labels\.event_id\s*\}\}/, `${name}: summary가 회차를 읽지 않는다`);
    assert.deepEqual([...new Set(labelRefs(r))], ['event_id'], `${name}: 주석이 읽는 $labels`);
  }
});

test('OPS-140-S4-A1 ③ 평시 처리량 급감 둘은 sev2·flow·for 5m이고 30분 창·지난주 같은 시각·절반·분당 20건 이상·온세일 윈도우 빼기가 있다', () => {
  const rules = ops140Groups()[0].rules ?? [];
  for (const [name, source] of OPS140_OFFPEAK) {
    const r = rules.find((x) => x.alert === name);
    assert.ok(r, `${name}이 없다`);
    assert.deepEqual(r.labels, { severity: 'sev2', kind: 'flow' }, `${name}: 라벨(회차·여정 없음)`);
    assert.equal(String(r.for), '5m', `${name}: for`);
    const e = squash(r.expr);
    const now = `sum(rate(${squash(source)}[30m]))`;
    const lastWeek = `sum(rate(${squash(source)}[30m]offset1w))`;
    for (const piece of [`(${now}orvector(0))`, `<0.5*${lastWeek}`, `${lastWeek}*60>=20`, 'admission_target[30m]', 'admission_target[30m]offset1w']) {
      assert.ok(e.includes(piece), `${name}: 식에 '${piece}'가 없다: ${r.expr}`);
    }
    assert.equal(r.annotations?.runbook_url, RB33, `${name}: runbook_url`);
    assert.equal(r.annotations?.dashboard_url, '/d/peaket-onsale', `${name}: dashboard_url`);
    assert.ok(String(r.annotations?.summary ?? '').trim() !== '', `${name}: summary`);
    assert.deepEqual(labelRefs(r), [], `${name}: 평시 경보 주석은 $labels를 읽지 않는다`);
  }
});

test('OPS-140-S4-A1 ④ 자원 누수 넷은 sev3·hygiene·for 1h이고 6시간 추세로 24시간 앞을 예측해 >=로 한도와 견주며 6시간 넘게 산 것만 보고 by·without가 없다', () => {
  const rules = ops140Groups()[1].rules ?? [];
  for (const [name, metric] of OPS140_LEAK) {
    const r = rules.find((x) => x.alert === name);
    assert.ok(r, `${name}이 없다`);
    assert.deepEqual(r.labels, { severity: 'sev3', kind: 'hygiene' }, `${name}: 라벨`);
    assert.equal(String(r.for), '1h', `${name}: for`);
    const e = squash(r.expr);
    assert.ok(new RegExp(`^predict_linear\\(${metric}(\\{[^}]*\\})?\\[6h\\],24\\*3600\\)>=`).test(e), `${name}: 'predict_linear(${metric}[6h], 24 * 3600) >=' 꼴이 아니다: ${r.expr}`);
    assert.ok(e.includes('>6*3600'), `${name}: 6시간 넘게 산 것만 보는 조건이 없다: ${r.expr}`);
    assert.ok(!/\b(by|without)\s*\(/.test(String(r.expr)), `${name}: by·without를 쓴다(container는 §8 허용 밖)`);
    assert.equal(r.annotations?.runbook_url, RB31, `${name}: runbook_url`);
    assert.equal(r.annotations?.dashboard_url, '/d/peaket-onsale', `${name}: dashboard_url`);
    assert.match(r.annotations?.summary ?? '', /\{\{\s*\$labels\.pod\s*\}\}/, `${name}: summary가 파드를 읽지 않는다`);
    assert.deepEqual([...new Set(labelRefs(r))], ['pod'], `${name}: 주석이 읽는 $labels`);
  }
  // 한도: 메모리는 kube-state-metrics 메모리 한도, FD·핸들은 process_max_fds, DB는 풀 상한(계획 §4.2)
  const limit = (name) => squash(rules.find((x) => x.alert === name)?.expr ?? '');
  assert.ok(limit('resource_leak_memory').includes('kube_pod_container_resource_limits{resource="memory",unit="byte"}'), 'memory 한도');
  assert.ok(limit('resource_leak_fds').includes('>=process_max_fds'), 'fds 한도');
  assert.ok(limit('resource_leak_handles').includes('>=process_max_fds'), 'handles 한도');
  assert.ok(limit('resource_leak_db_connections').includes('>=db_pool_connections_max'), 'db 한도');
  assert.doesNotMatch(readFileSync(OPS140_FILE, 'utf8'), /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

// ---------------------------------------------------------------------------
// OPS-140 '런북 없음' 위생 경보(F-01-11-s5)의 정적 시험(OPS-140-S5-A1).
// 정본: docs/observability.md §5 432행 끝 문장(ops-svc가 ops_alert_runbook_missing_total을 올리고 그 지표의 SEV3 위생 경보가 GitHub Issues 티켓이 된다),
//       §5 442행('런북 없음' 지표와 SEV3는 OPS-140 몫), §5 'alert-check'(주석 셋, $labels는 허용 라벨만), §4 '그 밖의 규칙 평가 간격'(30초).
// 계획: docs/review/plans/F-01-11-s5.md §3.7 [가정](감독 확정 §7 6): 식 sum(increase(ops_alert_runbook_missing_total[1d])) > 0, for 0m,
//       라벨 {severity: sev3, kind: hygiene}뿐, 주석 summary·runbook_url(docs/observability.md §5)·dashboard_url(관측 파이프라인 대시보드), $labels 없음.
// 합성 시계열 시험은 deploy/platform/observability/test/ops-140.test.yaml(OPS-140-S5-R1).
// ---------------------------------------------------------------------------
const OPS140_HYGIENE = 'ops_alert_runbook_missing';
const OBS_DOC = 'https://github.com/peaket/peaket/blob/develop/docs/observability.md';
/** 관측 파이프라인 대시보드(deploy/local/dashboards/platform/observability-pipeline.json uid) */
const OBS_PIPELINE = '/d/peaket-observability-pipeline';

test('OPS-140-S5-A1 ① ops-140.yaml은 묶음 넷(ops-140-flow·ops-140-leak·ops-140-hygiene·ops-140-image, 30초)이고 경보 열넷의 이름이 다른 규칙 파일과 겹치지 않는다', () => {
  const groups = ops140Groups();
  assert.deepEqual(groups.map((g) => g.name), ['ops-140-flow', 'ops-140-leak', 'ops-140-hygiene', 'ops-140-image'], '묶음 넷과 차례');
  const hygiene = groups[2];
  assert.equal(String(hygiene.interval), '30s');
  assert.deepEqual((hygiene.rules ?? []).map((r) => r.alert), [OPS140_HYGIENE], 'hygiene 묶음의 규칙');
  const image = groups[3];
  assert.equal(String(image.interval), '30s');
  assert.deepEqual((image.rules ?? []).map((r) => r.alert), [OPS140_IMAGE], 'image 묶음의 규칙');
  const all = groups.flatMap((g) => (g.rules ?? []).map((r) => r.alert));
  const fourteen = [
    ...OPS140_ONSALE.map(([n]) => n),
    ...OPS140_OFFPEAK.map(([n]) => n),
    ...OPS140_LEAK.map(([n]) => n),
    ...OPS140_LEAK_ONSALE,
    OPS140_HYGIENE,
    OPS140_IMAGE,
  ];
  assert.deepEqual([...all].sort(), [...fourteen].sort(), '경보 열넷');
  for (const dir of RULE_DIRS) {
    const abs = join(REPO, 'deploy', 'platform', 'observability', dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).filter((x) => /\.ya?ml$/.test(x))) {
      const full = join(abs, f);
      if (full === OPS140_FILE) continue;
      for (const d of parseAllDocuments(readFileSync(full, 'utf8')).map((x) => x.toJS()).filter(Boolean)) {
        for (const g of d?.spec?.groups ?? d?.groups ?? []) for (const r of g.rules ?? []) assert.ok(!r.alert || !fourteen.includes(r.alert), `${r.alert}이 ${dir}/${f}에도 있다`);
      }
    }
  }
});

test('OPS-140-S5-A1 ② 런북 없음 경보는 라벨이 정확히 sev3·hygiene이고 for 0m이며 식이 1일 창 증가의 합 > 0이다', () => {
  const hygiene = ops140Groups()[2];
  assert.ok(hygiene, '묶음 ops-140-hygiene이 없다');
  const r = (hygiene.rules ?? []).find((x) => x.alert === OPS140_HYGIENE);
  assert.ok(r, `${OPS140_HYGIENE}이 없다`);
  assert.deepEqual(r.labels, { severity: 'sev3', kind: 'hygiene' }, '라벨');
  assert.ok(r.for === undefined || /^0[smh]?$/.test(String(r.for)), `for ${r.for}`);
  const e = squash(r.expr);
  for (const piece of ['ops_alert_runbook_missing_total', '[1d]', '>0', 'sum(']) assert.ok(e.includes(piece), `식에 '${piece}'가 없다: ${r.expr}`);
  assert.equal(e, squash('sum(increase(ops_alert_runbook_missing_total[1d])) > 0'), `식: ${r.expr}`);
  assert.ok(!/\b(by|without)\s*\(/.test(String(r.expr)), 'by·without가 없다(경보 이름 라벨은 허용 밖)');
});

test('OPS-140-S5-A1 ③ 런북 없음 경보의 주석은 summary·runbook_url(관측 문서 §5)·dashboard_url(관측 파이프라인) 셋이고 $labels를 읽지 않는다', () => {
  const hygiene = ops140Groups()[2];
  assert.ok(hygiene, '묶음 ops-140-hygiene이 없다');
  const r = (hygiene.rules ?? []).find((x) => x.alert === OPS140_HYGIENE);
  assert.ok(r, `${OPS140_HYGIENE}이 없다`);
  assert.deepEqual(Object.keys(r.annotations ?? {}).sort(), ['dashboard_url', 'runbook_url', 'summary']);
  assert.ok(String(r.annotations.summary).trim() !== '', 'summary');
  assert.ok(String(r.annotations.runbook_url).startsWith(OBS_DOC), `runbook_url ${r.annotations.runbook_url}`);
  assert.equal(r.annotations.dashboard_url, OBS_PIPELINE);
  assert.deepEqual(labelRefs(r), [], '주석이 $labels를 읽는다');
  assert.doesNotMatch(JSON.stringify(r.annotations), /\$labels|\.Labels/, '주석에 라벨 틀');
});

// ---------------------------------------------------------------------------
// F011C ⑩ 대형·중형 온세일 윈도우 안 자원 누수 SEV2(F-01-11-close 계획 §3.3·§4).
// 정본: docs/observability.md §5 429행(대형·중형 온세일 윈도우 안에 한도에 닿을 자원 누수 의심은 SEV2)·
//       486행(자원 누수 의심 SEV3), ADR-0070. 계획 §3.3: 기존 SEV3 넷은 온세일 윈도우 밖일 때만 울리고,
//       같은 기본 식에 윈도우 안 조건을 단 SEV2 넷(resource_leak_*_onsale, for 1h, sev2·hygiene, runbook RB-31)을 더한다.
// 게이지가 없으면 or vector(0)으로 0이라 SEV3만 운다. 합성 시계열 시험은 deploy/platform/observability/test/ops-140.test.yaml.
// ---------------------------------------------------------------------------
test('F011C ⑩ 누수 SEV2 넷은 sev2·hygiene·for 1h이고 식이 온세일 윈도우 게이지(없으면 0)로 갈리며 SEV3 넷은 윈도우 밖만 본다', () => {
  const rules = ops140Groups()[1].rules ?? [];
  const by = (name) => {
    const hits = rules.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  for (let i = 0; i < OPS140_LEAK.length; i += 1) {
    const [base, metric] = OPS140_LEAK[i];
    const name = `${base}_onsale`;
    const r = by(name);
    assert.deepEqual(r.labels, { severity: 'sev2', kind: 'hygiene' }, `${name}: 라벨`);
    assert.equal(String(r.for), '1h', `${name}: for`);
    const e = squash(r.expr);
    assert.ok(e.includes(metric), `${name}: 식에 ${metric}이 없다: ${r.expr}`);
    for (const piece of ['onsale_window_active', 'onsale_window_upcoming', 'orvector(0)', '==1']) {
      assert.ok(e.includes(piece), `${name}: 식에 '${piece}'가 없다: ${r.expr}`);
    }
    assert.ok(!/\b(by|without)\s*\(/.test(String(r.expr)), `${name}: by·without을 썼다`);
    assert.equal(r.annotations?.runbook_url, RB31, `${name}: runbook_url`);
    assert.equal(r.annotations?.dashboard_url, '/d/peaket-onsale', `${name}: dashboard_url`);
    assert.match(r.annotations?.summary ?? '', /\{\{\s*\$labels\.pod\s*\}\}/, `${name}: summary가 파드를 읽지 않는다`);
    assert.deepEqual([...new Set(labelRefs(r))], ['pod'], `${name}: 주석이 읽는 $labels`);
    // SEV3는 같은 기본 식이되 게이지가 0일 때만(윈도우 밖) 운다
    const sev3 = by(base);
    const s3 = squash(sev3.expr);
    for (const piece of ['onsale_window_active', 'onsale_window_upcoming', 'orvector(0)', '==0']) {
      assert.ok(s3.includes(piece), `${base}: 식에 '${piece}'가 없다: ${sev3.expr}`);
    }
  }
  assert.equal(new Set(rules.map((r) => r.alert)).size, rules.length, '경보 이름이 겹친다');
});
