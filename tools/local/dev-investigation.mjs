// 호스트 개발 스택의 부정 거래 조사(SCR-070·071, F-04-10~19, ADR-0728). dev-stack.mjs가 부른다.
// - 조사 저장소 `inv`와 적재기(inv-ingest), 후보 계산기(inv-forensics)를 운영과 같은 길로 켠다. 팬이 한 일은 Kafka를 지나 1초쯤 뒤 기록된다.
// - 후보 묶음은 판매를 연 지 한 시간 뒤부터 나온다. 기다리지 않고 보도록 판매 중인 시드 회차 하나에 조사 시험 자료(inv-seed)를 넣어 둔다.
//   이 회차의 여정과 계정은 지어낸 것이다. 표는 없으므로 표 취소 조치는 진짜로 예매한 회차에서 본다.
// - 공연일 목록은 core DB에서 5초마다 다시 쓴다. 운영은 정기 작업이 쓴다(deploy/jobs-trust/inv-event-dates.yaml).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { demoUuid } from './demo-auth.mjs';
import { identitySeedRowsFor } from './fraud-approval-seed.mjs';
import { buildInvSeed, writeInvSeed } from './inv-seed/seed-inv.mjs';

/** 조사 시험 자료를 넣는 회차. 오픈 시각은 처음 만든 때 그대로 둔다(dev-content.mjs의 keepsSchedule) */
export const INVESTIGATION_EVENT_ID = 'e0000006-0000-4000-8000-000000000006';
const DATES_EVERY_MS = 5_000;
const MINUTE = 60_000;
/** 시드 회차는 기록이 이미 다 실렸다고 적는 가짜 파티션. 실제 파티션 번호와 겹치지 않는다 */
const SEED_PARTITION = 9_999;
const LONG_AFTER = '2099-12-31T00:00:00.000Z';
const PASSWORD_NAMES = ['inv_ingest_password', 'inv_reader_password', 'inv_purger_password', 'inv_reducer_password'];

const distOf = (root, service, file) => {
  const path = join(root, 'services', service, 'dist', file);
  if (!existsSync(path)) throw new Error(`${service}의 dist가 없다. 먼저 \`pnpm --filter @peaket/${service} build\`를 한 번 돌려라`);
  return path;
};

/** 조사 저장소의 표와 사용자를 만든다. 여러 번 돌려도 같다 */
export async function migrateInvestigation({ root, exec, password }) {
  const { migrateInv } = await import(pathToFileURL(distOf(root, 'inv-ingest', 'migrate.js')).href);
  await migrateInv(exec, join(root, 'data', 'clickhouse', 'inv'), 'single', Object.fromEntries(PASSWORD_NAMES.map((name) => [name, password])));
}

/** 접속기록의 표와 사용자. 로컬에는 수집기가 없어 표는 비었고, 수사기관 자료 요청의 접속기록은 0건으로 뽑힌다 */
export function accessLogStatements(root, password) {
  const dir = join(root, 'data', 'clickhouse', 'access-log');
  return ['001_access_log.sql', '002_users.sql']
    .flatMap((file) => readFileSync(join(dir, file), 'utf8').replaceAll('\r\n', '\n').replace(/^\s*--.*$/gm, '').split(/;\s*(?:\n|$)/))
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/ReplicatedMergeTree\('[^']*',\s*'\{replica\}'\)/g, 'MergeTree').replace(/\$\{PEAKET_AL_[A-Z_]+_PASSWORD\}/g, () => password.replaceAll('\\', '\\\\').replaceAll("'", "\\'")));
}

/** 적재기의 환경 값 */
export function investigationIngestEnv({ common, kafka, clickhouse, password, adminPort, identityGrpc, datesFile, asnFile }) {
  return {
    ...common,
    OTEL_SERVICE_NAME: 'inv-ingest',
    PEAKET_KAFKA_BROKERS: kafka,
    PEAKET_TELEMETRY_KAFKA_BROKERS: kafka,
    PEAKET_KAFKA_AUTH: 'plaintext',
    PEAKET_INV_CLICKHOUSE_URL: clickhouse,
    PEAKET_INV_CLICKHOUSE_USER: 'inv_ingest',
    PEAKET_INV_CLICKHOUSE_PASSWORD: password,
    PEAKET_INV_CLICKHOUSE_TOPOLOGY: 'single',
    PEAKET_INV_EVENT_DATES_FILE: datesFile,
    PEAKET_INV_ASN_TABLE: asnFile,
    PEAKET_IDENTITY_GRPC_URL: identityGrpc,
    PEAKET_ADMIN_PORT: String(adminPort),
  };
}

/** ops-svc가 조사 화면과 후보 계산에 쓰는 값 */
export function investigationOpsEnv({ root, clickhouse, password }) {
  return {
    PEAKET_CLICKHOUSE_URL: clickhouse,
    PEAKET_INV_READER_PASSWORD: password,
    PEAKET_INV_FORENSICS_CLI: join(root, 'services', 'inv-forensics', 'dist', 'main.js'),
    PEAKET_FRAUD_RULE_TRIAL: 'on',
    PEAKET_ACCESS_LOG_CLICKHOUSE_URL: clickhouse,
    PEAKET_AL_AUTHORITY_READER_PASSWORD: password,
  };
}

/** 회차마다의 공연일(한국 날짜)을 파일로 쓴다. 읽는 쪽이 쓰다 만 파일을 보지 않게 이름을 바꿔 놓는다 */
export async function writeEventDates(file, query) {
  const { rows } = await query("select id::text as id, to_char(starts_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as date from event");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify({ events: Object.fromEntries(rows.map((r) => [r.id, r.date])) }));
  renameSync(`${file}.tmp`, file);
}

/** 공연일 목록을 되풀이해 쓴다. 회차를 만든 뒤 바로 여는 로컬에서도 첫 기록이 버려지지 않는다 */
export function keepEventDates(file, query, log) {
  let isFailing = false;
  const timer = setInterval(() => {
    writeEventDates(file, query).then(
      () => (isFailing = false),
      (e) => {
        if (!isFailing) log(`공연일 목록을 쓰지 못했다(${DATES_EVERY_MS / 1000}초마다 다시 한다): ${e instanceof Error ? e.message : String(e)}`);
        isFailing = true;
      },
    );
  }, DATES_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/** 시험 자료의 계정 이름을 늘 같은 계정 ID로 바꾼다 */
const seedAccountId = (name) => demoUuid(`inv-seed:${name}`);

/** 시험 자료에 나오는 계정과 본인확인을 identity에 만든다. 이용 제한 같은 조치가 계정과 사람을 확인한다 */
function seedAccountsSql(accountIds) {
  const { verifications } = identitySeedRowsFor(accountIds, 'investigation');
  const hex = (bytes) => `decode('${bytes.toString('hex')}', 'hex')`;
  const accounts = accountIds.map((id) => `('${id}', 'fan', 'ACTIVE', '조사${id.slice(0, 6)}', now())`);
  const people = verifications.map((v) => `('${v.accountId}', ${hex(v.ciHmac)}, ${v.ciHmacKeyVersion}, ${hex(v.pid)}, ${v.pidKeyVersion}, now(), now(), '${v.sourceRecord}')`);
  return `insert into account (id, kind, status, nickname, created_at) values ${accounts.join(', ')} on conflict do nothing;
insert into identity_verification (account_id, ci_hmac, ci_hmac_key_version, pid, pid_key_version, verified_at, contact_verified_at, source_record) values ${people.join(', ')} on conflict do nothing`;
}

/**
 * 시드 회차에 조사 시험 자료를 넣는다. 이미 있으면 적재 진행만 다시 적는다(진행 기록은 30일 뒤 지워진다).
 * @param {{ exec: (sql: string, rows?: object[]) => Promise<string>, url: string, password: string, psql: (db: string, sql: string) => Promise<{ rows: any[] }>, nowMs: number }} d
 * @returns {Promise<'seeded' | 'kept' | 'missing'>} missing은 그 회차가 아직 없다
 */
export async function seedInvestigation({ exec, url, password, psql, nowMs }) {
  const { rows } = await psql('peaket_demo_core', `select open_at, to_char(starts_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as date from event where id = '${INVESTIGATION_EVENT_ID}'`);
  if (rows.length === 0) return 'missing';
  const opensAtMs = new Date(rows[0].open_at).getTime();
  const progress = { topic: 'trade.seats', partition: SEED_PARTITION, offset: 1, ingested_at: nowMs, read_to: Date.parse(LONG_AFTER) };
  await exec('INSERT INTO inv.inv_ingest_progress (topic, partition, event_id, offset, ingested_at, read_to)', [{ ...progress, event_id: '' }, { ...progress, event_id: INVESTIGATION_EVENT_ID }]);
  if ((await exec(`SELECT count() FROM inv.inv_step WHERE event_id = '${INVESTIGATION_EVENT_ID}' AND startsWith(pid, 'plant-') FORMAT TabSeparated`)) !== '0') return 'kept';

  const seed = buildInvSeed({
    eventId: INVESTIGATION_EVENT_ID,
    performanceDate: rows[0].date,
    saleStartMs: opensAtMs,
    // 오픈 한 시간 뒤의 첫 기록 고정에 들어가게 그 전에 실린 것으로 적는다
    ingestedAt: new Date(opensAtMs + 30 * MINUTE).toISOString(),
    accountIdOf: seedAccountId,
  });
  const accountIds = [...new Set([...seed.requests, ...seed.steps, ...seed.links].map((r) => r.account_id).filter(Boolean))];
  await psql('peaket_demo_identity', seedAccountsSql(accountIds));
  await writeInvSeed(seed, { url, password });
  return 'seeded';
}

/** 더미 자료가 만든 봇 표본(dev-console-content.mjs)의 후보 원장. 없으면 '사람'·'봇' 판정이 503이다 */
export async function syncBotSamples({ exec, psql, nowMs }) {
  const { rows } = await psql(
    'peaket_demo_ops',
    `select b.event_id, s.review_batch, s.applied_verdict, s.verdict_event_key, s.sample_ref as session_ref from bot_review_sample s join bot_review_batch b on b.id = s.batch_id where s.verdict_event_key is not null`,
  );
  const known = new Set((await exec('SELECT DISTINCT toString(verdict_event_key) FROM trust.bot_sample_review FORMAT TabSeparated')).split('\n'));
  const missing = rows.filter((r) => !known.has(r.verdict_event_key));
  if (missing.length === 0) return 0;
  await exec(
    'INSERT INTO trust.bot_sample_review (event_id, review_batch, applied_verdict, verdict_event_key, session_ref, pid, evidence_available, occurred_at, open_at, retain_until)',
    missing.map((r) => ({ ...r, pid: demoUuid(`bot-sample:${r.session_ref}`), evidence_available: ['TIMELINE'], occurred_at: nowMs, open_at: nowMs, retain_until: nowMs + 30 * 24 * 60 * MINUTE })),
  );
  return missing.length;
}
