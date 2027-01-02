#!/usr/bin/env node
// 호스트 개발 스택(2026-12-18): Docker는 PostgreSQL·Valkey·Kafka·ClickHouse·Prometheus만 띄우고, 서비스는 호스트 Node로 실행해
// 서비스 src/를 고치면 감지해서 그 서비스만 tsc로 다시 굽고 재시작한다. kind/데모 이미지 재빌드는 쓰지 않는다.
// 데이터는 `.cache/peaket-dev/snapshot/`에 한 번 떠 둔 시드 스냅샷을 쓴다. 없으면 로컬 kind 데모 무대에서 `snapshot`으로 만든다.
// 쓰는 법(저장소 뿌리): node tools/local/dev-stack.mjs up [--no-frontends] [--solapi-sim] [--auto-admission] | down [--all] | reset | snapshot | status
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { dirname, join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { applyLocalAccounts } from './dev-accounts.mjs';
import { CLICKHOUSE_VOLUME, clickhouseClient, clickhouseRunArgs, dropSyncedSeatMaps, migrateClickhouse } from './dev-clickhouse.mjs';
import { accessLogStatements, investigationIngestEnv, investigationOpsEnv, keepEventDates, migrateInvestigation, seedInvestigation, syncBotSamples, writeEventDates } from './dev-investigation.mjs';
import { LOCAL_ASN_TABLE, networksFileOf } from './dev-network.mjs';
import { faultsFileOf, readFaults } from './dev-nogo.mjs';
import { preparePrometheus, PROMETHEUS_VOLUME } from './dev-prometheus.mjs';
import { readinessMeasures, startReadinessExporter, withFaults } from './dev-readiness.mjs';
import { auditEnv, blockListEnv, errorsEnv, fileStorageEnv, LOCAL_HOLIDAYS, LOCAL_VAPID_PUBLIC_KEY, localKey, localTrustRules, SCANNED_BUCKETS } from './dev-settings.mjs';
import { burnFileOf, startBurnExporter } from './dev-slo-burn.mjs';
import { readRefusedEvents, refusedEventsFileOf, startTicketRelay } from './dev-ticket-issue.mjs';
import { closeEnv, DBT_INSTALL, dbtBin, grantReaders, ingestEnv, keepClosing } from './dev-warehouse.mjs';
import { openStage } from './flows/lib/stage.mjs';
import { LOCAL_PORTONE_EVENT_ID, localPgAssignmentSql, localPortoneEnv, localTossPayoutEnv, localVirtualAccountEnv, parsePgSecrets, PORTONE_KEYS, PORTONE_PROVIDERS_KEY, portoneTestKeys } from './local-pg.mjs';
import { localSolapiEnv } from './local-solapi.mjs';
import { notYetOpenEventIds, staleQueueKeys } from './queue-state.mjs';
import { prepareSnapshotSql } from './snapshot-sql.mjs';
import { watchSource } from './source-watch.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEV = join(ROOT, '.cache', 'peaket-dev');
const SNAP = join(DEV, 'snapshot');
const LOGS = join(DEV, 'logs');
const PIDS_FILE = join(DEV, 'pids.json');
const STACK_FILE = join(DEV, 'stack.pid');
const KUBECTL = join(ROOT, '.cache', 'peaket-tools', 'kubectl-v1.35.8', 'kubectl.exe');
const KUBECONFIG = join(ROOT, '.cache', 'peaket-tools', 'kubeconfig-lane4-demo');

const P = Object.freeze({
  postgres: 55432,
  valkey: 56379,
  kafka: 59092,
  clickhouse: 58123,
  prometheus: 29090,
  identityHttp: 28080,
  identityGrpc: 25051,
  identityMgmt: 29460,
  coreHttp: 28081,
  coreGrpc: 25052,
  coreMgmt: 29461,
  queueHttp: 28082,
  queueGrpc: 25053,
  queueMgmt: 29462,
  admissionHttp: 28086,
  admissionMgmt: 29463,
  purchaseHttp: 28083,
  purchaseGrpc: 25054,
  purchaseMgmt: 29464,
  paymentHttp: 28084,
  paymentGrpc: 25055,
  paymentMgmt: 29465,
  relayMgmt: 29466,
  identityRelayMgmt: 29479,
  pgSim: 28085,
  ticketHttp: 28087,
  ticketGrpc: 25058,
  ticketMgmt: 29467,
  opsHttp: 28088,
  opsMgmt: 29468,
  opsAlertInbox: 28091,
  readinessMetrics: 29482,
  burnMetrics: 29483,
  paymentRelayMgmt: 29469,
  coreRelayMgmt: 29473,
  opsRelayMgmt: 29480,
  ticketRelayMgmt: 29481,
  opsRtMgmt: 29474,
  analyticsIngestMgmt: 29475,
  invIngestMgmt: 29476,
  trustHttp: 28089,
  trustGrpc: 25059,
  trustMgmt: 29470,
  realtimeHttp: 28090,
  realtimeMgmt: 29471,
  queueControl: 25061,
  admissionControl: 25062,
  purchaseControl: 25063,
  paymentControl: 25064,
  ticketRelay: 25065,
  seatmapGrpc: 25057,
  imageGrpc: 25056,
  gatewayWeb: 4010,
  gatewayQueue: 4011,
  partnerGateway: 4012,
  scannerGateway: 4013,
  staffGateway: 4014,
  oidc: 18900,
  mockIdv: 28920,
  mockSiteverify: 28921,
  imageHttp: 28922,
  localEdge: 28923,
  solapiSim: 28924,
  fileStore: 28925,
  webhookReceiver: 28926,
  errors: 28927,
  web: 3000,
  partner: 3001,
  consoleHost: 3002,
  scanner: 3003,
  queueRoom: 3004,
});

/** 이미지 출처(운영의 img.peaket.example 자리). core-svc가 주는 그림 주소와 웹 CSP의 img가 이 값을 함께 쓴다 */
const IMAGE_ORIGIN = `http://127.0.0.1:${P.imageHttp}`;

const C = Object.freeze({
  postgres: 'peaket-dev-postgres',
  valkey: 'peaket-dev-valkey',
  kafka: 'peaket-dev-kafka',
  clickhouse: 'peaket-dev-clickhouse',
  prometheus: 'peaket-dev-prometheus',
});

const BIN = Object.freeze({
  webNext: join(ROOT, 'apps/web/node_modules/next/dist/bin/next'),
  partnerNext: join(ROOT, 'apps/partner/node_modules/next/dist/bin/next'),
  consoleWebpack: join(ROOT, 'apps/console-host/node_modules/webpack-cli/bin/cli.js'),
  queueRoomVite: join(ROOT, 'apps/web/queue-room/node_modules/vite/bin/vite.js'),
  scannerVite: join(ROOT, 'apps/scanner/node_modules/vite/bin/vite.js'),
});

const usage = () => {
  console.error('쓰는 법: node tools/local/dev-stack.mjs up [--no-frontends] [--solapi-sim] [--auto-admission] | down [--all] | reset | snapshot | status');
  process.exit(2);
};

const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...o });
const docker = (args, o = {}) => sh('docker', args, o);
const dockerQuiet = (args) => {
  try {
    return docker(args, { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    return null;
  }
};
const has = (p) => existsSync(p);
const readText = (p) => readFileSync(p, 'utf8');
const tail = (p, n = 30) => {
  try {
    return readText(p).split(/\r?\n/).slice(-n).join('\n');
  } catch {
    return '';
  }
};

function kubectlEnv() {
  if (!has(KUBECTL)) throw new Error(`kubectl 캐시가 없다: ${KUBECTL}(먼저 cluster.mjs demo로 도구를 받는다)`);
  if (!has(KUBECONFIG)) throw new Error(`kind 데모 kubeconfig가 없다: ${KUBECONFIG}`);
  return { ...process.env, KUBECONFIG };
}
const kubectl = (args, o = {}) => sh(KUBECTL, args, { env: kubectlEnv(), maxBuffer: 64 * 1024 * 1024, ...o });

function portOpen(port) {
  return new Promise((resolve) => {
    const s = netConnect(port, '127.0.0.1');
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}
async function waitPort(port, ms = 60_000, what = `포트 ${port}`) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await portOpen(port)) return;
    await sleep(250);
  }
  throw new Error(`${what}가 ${Math.round(ms / 1000)}초 안에 열리지 않았다`);
}
async function waitHttp(url, ms = 120_000, what = url) {
  const until = Date.now() + ms;
  let last = '';
  while (Date.now() < until) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3_000) });
      if (r.status < 500) return;
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e?.cause?.code ?? e?.message ?? String(e);
    }
    await sleep(500);
  }
  throw new Error(`${what}가 준비되지 않았다: ${last}`);
}

function loadDemoSecrets() {
  // demo-auth·demo-objects의 데모 시험 비밀을 그대로 쓴다(.cache/peaket-tools/demo-secrets).
  return import('./demo-auth.mjs').then(async (auth) => {
    const { demoDatabaseInitSql, demoCoreRolesSql, demoOpsRolesSql, demoSecrets, DEMO_DATABASES, DEMO_TRUST_RULES } = await import('./demo-objects.mjs');
    const prepared = auth.prepareDemoSecrets();
    const objects = demoSecrets({ keys: prepared.secrets, bootstrap: prepared.bootstrap });
    const secret = (name) => {
      const o = objects.find((x) => x.metadata?.name === name);
      if (!o) throw new Error(`데모 비밀 ${name}을 만들지 못했다`);
      return { ...(o.stringData ?? {}) };
    };
    return { keys: prepared.secrets, bootstrap: prepared.bootstrap, secret, demoDatabaseInitSql, demoCoreRolesSql, demoOpsRolesSql, DEMO_DATABASES, DEMO_TRUST_RULES };
  });
}

/** 클러스터 안 주소를 호스트 주소로 바꾸는 표. 왼쪽이 `호스트:포트`면 오른쪽도 `호스트:포트`다(원래 값에 `http://`가 이미 붙어 있다) */
const HOST_MAP = () => [
  ['demo-postgres.purchase.svc.cluster.local:5432', `127.0.0.1:${P.postgres}`],
  ['demo-valkey.purchase.svc.cluster.local:6379', `127.0.0.1:${P.valkey}`],
  ['peaket-kafka-bootstrap.kafka.svc.cluster.local:9092', `127.0.0.1:${P.kafka}`],
  ['identity-svc.core.svc.cluster.local:50051', `127.0.0.1:${P.identityGrpc}`],
  ['identity-svc.core.svc.cluster.local:8080', `127.0.0.1:${P.identityHttp}`],
  ['core-svc.core.svc.cluster.local:50051', `127.0.0.1:${P.coreGrpc}`],
  ['core-svc.core.svc.cluster.local:8080', `127.0.0.1:${P.coreHttp}`],
  ['core-svc:8080', `127.0.0.1:${P.coreHttp}`],
  ['bundle.purchase.svc.cluster.local:50053', `127.0.0.1:${P.purchaseGrpc}`],
  ['bundle.payment.svc.cluster.local:50051', `127.0.0.1:${P.paymentGrpc}`],
  ['bundle.purchase.svc.cluster.local:8081', `127.0.0.1:${P.purchaseHttp}`],
  ['bundle.purchase.svc.cluster.local:8084', `127.0.0.1:${P.paymentHttp}`],
  ['ticket-svc.ticket.svc.cluster.local:50051', `127.0.0.1:${P.ticketGrpc}`],
  ['trust-svc.trust.svc.cluster.local:50051', `127.0.0.1:${P.trustGrpc}`],
  ['ops-svc.core.svc.cluster.local:8080', `127.0.0.1:${P.opsHttp}`],
  ['pg-simulator.purchase.svc.cluster.local:8790', `127.0.0.1:${P.pgSim}`],
  ['mock-oidc.web.svc.cluster.local:18900', `127.0.0.1:${P.oidc}`],
  ['https://www.peaket.example:18441', 'http://localhost:3000'],
  ['https://staff.peaket.example:18441', 'http://staff.localhost:3000'],
  ['https://partner.peaket.example:18443', 'http://localhost:3001'],
  ['https://console.peaket.example:18444', 'http://localhost:3002'],
  ['https://scanner-api.peaket.example:18445', 'http://localhost:3003'],
  ['https://scanner.peaket.example:18445', 'http://localhost:3003'],
];
function adaptValue(v) {
  if (typeof v !== 'string') return v;
  let out = v;
  for (const [from, to] of HOST_MAP()) out = out.split(from).join(to);
  return out;
}
function adaptEnv(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, adaptValue(v)]));
}
function parseEnvText(text) {
  const out = {};
  for (const raw of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1);
  }
  return out;
}

/**
 * 로컬 결제사 시험 키(저장소 뿌리의 pg-secrets..env 또는 환경 값).
 * 토스페이먼츠 테스트 키가 있으면 로컬 결제도 시뮬레이터가 아니라 토스 테스트 API(결제창 + 승인)로 붙인다.
 * 파일 값은 이 프로세스의 payment-svc 환경으로만 넘기고 브라우저 묶음·로그에는 싣지 않는다.
 */
function loadPgSecrets() {
  const file = process.env.PEAKET_PG_SECRETS_FILE?.trim() || join(ROOT, 'pg-secrets..env');
  const out = has(file) ? parsePgSecrets(readText(file)) : {};
  for (const key of ['PEAKET_PG_TOSS_SECRET_KEY', 'PEAKET_PG_TOSS_CLIENT_KEY', 'PEAKET_PG_TOSS_URL', 'PEAKET_PG_TOSS_CALLS_PER_SECOND', ...PORTONE_KEYS, PORTONE_PROVIDERS_KEY]) {
    const value = process.env[key]?.trim();
    if (value) out[key] = value;
  }
  return out;
}

function tossTestKeysReady(pgSecrets) {
  return Boolean(pgSecrets.PEAKET_PG_TOSS_SECRET_KEY && pgSecrets.PEAKET_PG_TOSS_CLIENT_KEY);
}

/**
 * 토스 시험 키가 있으면 회차 결제사 지정을 로컬 기본값에 맞추고, 스냅샷에 남은 전환·정지 행을 지운다.
 * core-svc가 자기 DB의 지정(원본)을 payment-svc에 주기로 다시 보내므로 두 DB를 함께 고친다. 사본만 고치면 몇 분 뒤 되돌아간다.
 */
async function syncLocalPaymentPg(pgSecrets) {
  if (!tossTestKeysReady(pgSecrets)) return;
  const portone = portoneTestKeys(pgSecrets);
  if (portone.reason) console.warn(`[dev-stack] 포트원 시험 결제를 켜지 않는다: ${portone.reason}`);
  const sql = localPgAssignmentSql(portone.ready);
  await psql('peaket_demo_core', sql.core);
  await psql('peaket_demo_payment', sql.payment);
  await psql('peaket_demo_payment', `delete from pg_switch`);
  await psql('peaket_demo_payment', `delete from payment_entry_pause`);
  console.log(`로컬 회차 결제사를 토스로 맞췄다${portone.ready ? `(회차 ${LOCAL_PORTONE_EVENT_ID}만 포트원)` : ''}`);
}

/** 로컬 판매 승인 요청에 쓰는 정산 계좌. 데모 시드(demo-seed.mjs)와 같은 신한은행(88) 가짜 계좌다 */
const LOCAL_PAYOUT_ACCOUNT = Object.freeze({ bank: 'SHINHAN', accountNumber: '000000000000' });

/**
 * 결제사 흉내 서버(pg-simulator)에 시드 파트너의 예금주를 등록한다. 등록한 계좌가 없으면 판매 승인 요청이 422 payout-account-holder-mismatch로 막힌다.
 * 흉내 서버는 메모리에만 담아 두므로 up마다 다시 부른다. 외부 결제사는 부르지 않는다. 실패해도 스택은 띄운다(경고만).
 */
async function registerLocalPayoutHolder(simulatorKey) {
  const { readSeed } = await import('./demo-auth.mjs');
  const holderName = readSeed().promoters[0].legalName;
  try {
    const res = await fetch(`http://127.0.0.1:${P.pgSim}/sim/portone/bank-account-holders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${simulatorKey}:`).toString('base64')}` },
      body: JSON.stringify({ ...LOCAL_PAYOUT_ACCOUNT, holderName }),
    });
    if (!res.ok) console.warn(`[dev-stack] 로컬 정산 계좌 예금주 등록 응답 ${res.status}`);
  } catch (e) {
    console.warn(`[dev-stack] 로컬 정산 계좌 예금주 등록 실패: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * 흉내 서버에 시드 파트너의 지급대행 등록을 다시 만든다. 우리 DB에는 등록 행이 남는데 흉내 서버는 다시 켜면 잊어,
 * 이것이 없으면 파트너 콘솔의 [계좌 바꾸기]가 502 payout-agency-update-failed로 끝나고 지급이 멈춘다.
 * 파트너 ID는 payment-svc와 같은 규칙(peaket-<판매자 ID>)이다. 실패해도 스택은 띄운다(경고만).
 */
async function registerLocalPayoutPartner({ simulatorKey, contractId }) {
  const { demoUuid, readSeed } = await import('./demo-auth.mjs');
  const promoter = readSeed().promoters[0];
  try {
    const res = await fetch(`http://127.0.0.1:${P.pgSim}/platform/partners`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `PortOne ${simulatorKey}` },
      body: JSON.stringify({
        id: `peaket-${demoUuid(`promoter:${promoter.key}`)}`,
        name: promoter.legalName,
        contact: { name: promoter.representative, email: promoter.email, phoneNumber: promoter.phone },
        account: { bank: LOCAL_PAYOUT_ACCOUNT.bank, currency: 'KRW', number: LOCAL_PAYOUT_ACCOUNT.accountNumber, holder: promoter.legalName },
        defaultContractId: contractId,
        type: { business: { companyName: promoter.legalName, representativeName: promoter.representative, businessRegistrationNumber: promoter.businessRegNo.replace(/\D/g, '') } },
      }),
    });
    if (!res.ok && res.status !== 409) console.warn(`[dev-stack] 로컬 지급대행 파트너 등록 응답 ${res.status}`);
  } catch (e) {
    console.warn(`[dev-stack] 로컬 지급대행 파트너 등록 실패: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * 결제 DB에 남은 토스 셀러(지급대행에 등록한 파트너)를 흉내 서버에 다시 넣는다. 흉내 서버는 다시 켜면 잊어,
 * 이것이 없으면 이미 등록한 파트너의 판매 승인 요청과 [계좌 바꾸기]가 502로 끝난다. 실패해도 스택은 띄운다(경고만).
 */
async function restoreLocalTossSellers(simulatorKey) {
  try {
    const { rows } = await psql('peaket_demo_payment', 'select toss_seller_id, ref_seller_id, status from toss_seller');
    for (const row of rows) {
      const res = await fetch(`http://127.0.0.1:${P.pgSim}/sim/toss/sellers`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${simulatorKey}:`).toString('base64')}` },
        body: JSON.stringify({ id: row.toss_seller_id, refSellerId: row.ref_seller_id, status: row.status }),
      });
      if (!res.ok) console.warn(`[dev-stack] 로컬 토스 셀러 다시 넣기 응답 ${res.status}`);
    }
  } catch (e) {
    console.warn(`[dev-stack] 로컬 토스 셀러 다시 넣기 실패: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---------- 스냅샷(kind의 시드 데이터를 한 번만 옮긴다) ----------

function copyPodDir(ns, deploy, podDir, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const listing = kubectl(['-n', ns, 'exec', `deploy/${deploy}`, '--', 'find', podDir, '-type', 'f'], { encoding: 'utf8' });
  for (const file of listing.split(/\r?\n/).filter(Boolean)) {
    const rel = relative(podDir, file);
    const out = join(dest, rel);
    mkdirSync(dirname(out), { recursive: true });
    const buf = execFileSync(KUBECTL, ['-n', ns, 'exec', `deploy/${deploy}`, '--', 'cat', file], { env: kubectlEnv(), maxBuffer: 64 * 1024 * 1024 });
    writeFileSync(out, buf);
  }
}

function snapshotFromKind() {
  mkdirSync(SNAP, { recursive: true });
  for (const key of ['core', 'identity', 'purchase', 'payment', 'ticket']) {
    const db = { core: 'peaket_demo_core', identity: 'peaket_demo_identity', purchase: 'peaket_demo_purchase', payment: 'peaket_demo_payment', ticket: 'peaket_demo_ticket' }[key];
    const sql = kubectl(['-n', 'purchase', 'exec', 'deploy/demo-postgres', '--', 'pg_dump', '-U', 'postgres', '-d', db, '--data-only', '--no-owner', '--no-privileges']);
    writeFileSync(join(SNAP, `db-${key}.sql`), sql);
  }
  copyPodDir('core', 'core-svc', '/var/peaket/public', join(SNAP, 'core-public'));
  copyPodDir('purchase', 'bundle', '/tmp/seatmaps', join(SNAP, 'seatmaps'));
  const rdb = spawnSync(KUBECTL, ['-n', 'purchase', 'exec', 'deploy/demo-valkey', '--', 'sh', '-c', 'valkey-cli --rdb /dev/stdout'], { env: kubectlEnv(), maxBuffer: 64 * 1024 * 1024 });
  if (!rdb.stdout?.subarray(0, 5).equals(Buffer.from('REDIS'))) throw new Error('Valkey RDB를 받지 못했다');
  writeFileSync(join(SNAP, 'valkey.rdb'), rdb.stdout);
  console.log(`스냅샷을 만들었다: DB 5개, 공개 파일, 좌석맵, Valkey RDB ${rdb.stdout.length}바이트 → ${SNAP}`);
}

function ensureSnapshot() {
  const need = ['db-core.sql', 'db-identity.sql', 'db-purchase.sql', 'db-payment.sql', 'valkey.rdb', 'core-public', 'seatmaps'];
  const missing = need.filter((x) => !has(join(SNAP, x)));
  if (missing.length === 0) return;
  if (!has(KUBECTL) || !has(KUBECONFIG)) {
    throw new Error(`스냅샷이 없다(${missing.join(', ')}). kind 데모 무대가 떠 있을 때 \`node tools/local/dev-stack.mjs snapshot\`을 한 번 실행해 달라`);
  }
  snapshotFromKind();
}

// ---------- Docker 인프라 ----------

function containerState(name) {
  try {
    return docker(['inspect', '-f', '{{.State.Running}}', name]).trim() === 'true' ? 'running' : 'stopped';
  } catch {
    return 'missing';
  }
}

function ensureContainer(name, runArgs) {
  const st = containerState(name);
  if (st === 'running') return;
  if (st === 'stopped') {
    docker(['start', name]);
    return;
  }
  docker(['run', '-d', '--name', name, ...runArgs]);
}

function ensureValkey() {
  ensureContainer(C.valkey, ['-p', `127.0.0.1:${P.valkey}:6379`, 'valkey/valkey:8.1-alpine', 'valkey-server', '--protected-mode', 'no', '--appendonly', 'no', '--save', '']);
  for (let i = 0; i < 60; i++) {
    try {
      if (docker(['exec', C.valkey, 'valkey-cli', 'PING']).trim() === 'PONG') return;
    } catch {
      // 준비 중
    }
    execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 300)']);
  }
  throw new Error('로컬 Valkey가 준비되지 않았다');
}

function ensureKafka(topics) {
  ensureContainer(C.kafka, [
    '-p', `127.0.0.1:${P.kafka}:29092`,
    '-e', 'CLUSTER_ID=cGVha2V0LWRldi1rYWZrYQ',
    '-e', 'KAFKA_NODE_ID=1',
    '-e', 'KAFKA_PROCESS_ROLES=broker,controller',
    '-e', 'KAFKA_LISTENERS=INTERNAL://:9092,EXTERNAL://:29092,CONTROLLER://:29093',
    '-e', `KAFKA_ADVERTISED_LISTENERS=INTERNAL://127.0.0.1:9092,EXTERNAL://127.0.0.1:${P.kafka}`,
    '-e', 'KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,INTERNAL:PLAINTEXT,EXTERNAL:PLAINTEXT',
    '-e', 'KAFKA_INTER_BROKER_LISTENER_NAME=INTERNAL',
    '-e', 'KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER',
    '-e', 'KAFKA_CONTROLLER_QUORUM_VOTERS=1@127.0.0.1:29093',
    '-e', 'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1',
    '-e', 'KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1',
    '-e', 'KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1',
    '-e', 'KAFKA_MIN_INSYNC_REPLICAS=1',
    '-e', 'KAFKA_DEFAULT_REPLICATION_FACTOR=1',
    '-e', 'KAFKA_AUTO_CREATE_TOPICS_ENABLE=false',
    '-e', 'KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0',
    '-e', 'KAFKA_HEAP_OPTS=-Xmx512m -Xms256m',
    'apache/kafka:3.9.2',
  ]);
  let up = false;
  for (let i = 0; i < 120; i++) {
    try {
      docker(['exec', C.kafka, '/opt/kafka/bin/kafka-broker-api-versions.sh', '--bootstrap-server', '127.0.0.1:9092']);
      up = true;
      break;
    } catch {
      execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 1000)']);
    }
  }
  if (!up) throw new Error('로컬 Kafka가 준비되지 않았다');
  const existing = new Set(
    docker(['exec', C.kafka, '/opt/kafka/bin/kafka-topics.sh', '--bootstrap-server', '127.0.0.1:9092', '--list'])
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  for (const t of topics) {
    if (existing.has(t)) continue;
    const args = ['exec', C.kafka, '/opt/kafka/bin/kafka-topics.sh', '--bootstrap-server', '127.0.0.1:9092', '--create', '--if-not-exists', '--topic', t, '--partitions', '1', '--replication-factor', '1'];
    if (t === 'control.settings') args.push('--config', 'cleanup.policy=compact', '--config', 'min.compaction.lag.ms=86400000', '--config', 'delete.retention.ms=604800000');
    docker(args);
  }
}

const PROMETHEUS_URL = `http://127.0.0.1:${P.prometheus}`;

/** 지표를 긁을 서비스. 이름은 운영의 app 이름표와 같다 */
const METRIC_TARGETS = Object.freeze({
  'identity-svc': P.identityMgmt,
  'core-svc': P.coreMgmt,
  'queue-svc': P.queueMgmt,
  'admission-ctrl': P.admissionMgmt,
  'purchase-svc': P.purchaseMgmt,
  'purchase-svc-outbox-relay': P.relayMgmt,
  'payment-svc': P.paymentMgmt,
  'payment-svc-outbox-relay': P.paymentRelayMgmt,
  'ticket-svc': P.ticketMgmt,
  'ops-svc': P.opsMgmt,
  'ops-rt': P.opsRtMgmt,
  'trust-svc': P.trustMgmt,
  'realtime-gw': P.realtimeMgmt,
  'inv-ingest': P.invIngestMgmt,
  'dev-readiness': P.readinessMetrics,
  'dev-slo-burn': P.burnMetrics,
});

/** 관제 그래프의 지표 저장소를 띄운다. 긁을 대상과 규칙이 바뀌었을 수 있어 컨테이너는 늘 새로 만들고, 쌓은 값은 볼륨에 남는다 */
function startPrometheus() {
  const runArgs = preparePrometheus({ root: ROOT, dir: join(DEV, 'prometheus'), port: P.prometheus, targets: METRIC_TARGETS });
  dockerQuiet(['rm', '-f', C.prometheus]);
  docker(['run', '-d', '--name', C.prometheus, ...runArgs]);
}

const CLICKHOUSE_URL = `http://127.0.0.1:${P.clickhouse}`;

/** 회차마다의 공연일. 조사 적재기가 켜 둔 채로 다시 읽는다 */
const EVENT_DATES_FILE = join(DEV, 'inv-event-dates.json');
const ASN_TABLE_FILE = join(DEV, 'asn-table.json');
const HOLIDAYS_FILE = join(DEV, 'holidays.json');

/** 실시간 집계 저장소를 띄우고 표·사용자를 넣는다. 문장을 보내는 함수를 돌려준다 */
async function ensureClickHouse(password) {
  ensureContainer(C.clickhouse, clickhouseRunArgs({ port: P.clickhouse, password }));
  const exec = clickhouseClient({ url: CLICKHOUSE_URL, password });
  await waitHttp(`${CLICKHOUSE_URL}/ping`, 120_000, '로컬 ClickHouse');
  await migrateClickhouse({ root: ROOT, exec, password });
  await migrateInvestigation({ root: ROOT, exec, password });
  for (const statement of accessLogStatements(ROOT, password)) await exec(statement);
  return exec;
}

/**
 * 순번 기록을 지운 회차만 대기열의 실시간 누적을 비운다. 누적만 남으면 아무도 없는데 대기 중인 사람이 있는 것으로 보이고,
 * 순번이 남은 회차의 누적을 지우면 기다리는 사람이 없는 것으로 보인다.
 * 스냅샷을 막 부어 모두 지웠을 때는 아직 읽지 않은 옛 집계도 다시 실리지 않게 Kafka의 telemetry.queue 레코드를 함께 지운다
 */
async function clearQueueTotals(clickhouse, { restored, notYetOpen }) {
  if (!restored) {
    if (notYetOpen.length > 0) await clickhouse(`DELETE FROM rt.queue_aggregate WHERE event_id IN (${notYetOpen.map((id) => `'${id}'`).join(', ')})`);
    return;
  }
  const offsets = JSON.stringify({ version: 1, partitions: [{ topic: 'telemetry.queue', partition: 0, offset: -1 }] });
  docker(['exec', C.kafka, 'sh', '-c', `echo '${offsets}' > /tmp/clear-queue.json && /opt/kafka/bin/kafka-delete-records.sh --bootstrap-server 127.0.0.1:9092 --offset-json-file /tmp/clear-queue.json`]);
  await clickhouse('TRUNCATE TABLE rt.queue_aggregate');
}

/** 회차 기준 자료가 놓이는 폴더(운영의 분석 수집 버킷 자리)와 공연 리포트 폴더 */
const INTAKE_DIR = join(DEV, 'analytics-intake');
const REPORT_DIR = join(DEV, 'analytics-reports');

/** 한 번 돌고 끝나는 일을 띄우고 끝 코드를 돌려준다 */
function runOnce(name, args, env) {
  const fd = openSync(join(LOGS, `${name}.log`), 'a');
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...osEnv(), ...env }, stdio: ['ignore', fd, fd], windowsHide: true });
  closeSync(fd);
  const entry = { name, pid: child.pid };
  children.push(entry);
  return new Promise((done) => {
    child.once('error', () => done(1));
    child.once('exit', (code) => {
      children.splice(children.indexOf(entry), 1);
      done(code ?? 1);
    });
  });
}

/** 운영 명령과 이의를 수집 폴더에 쓴다(운영은 30분마다 도는 ops-record-export, ADR-0703). 실패해도 마감은 돈다 */
const exportOpsRecords = () =>
  runOnce('ops-record-export', [join(ROOT, 'services/ops-svc/dist/jobs/ops-record-export.js')], {
    PEAKET_ENV: 'local',
    PEAKET_DATABASE_URL: pgUrl(demoDbUsers.ops, 'peaket_demo_ops', pgPassword),
    PEAKET_ANALYTICS_INTAKE_DIR: INTAKE_DIR,
  });

/** 마감 실행기를 한 번 부르고 끝 코드를 돌려준다. dbt가 없으면 기준 자료만 싣는다(파트너 판매 현황의 좌석 수가 여기서 온다) */
function runCloseRunner(password, dbt) {
  const env = closeEnv({ root: ROOT, dbt, clickhousePort: P.clickhouse, password, intakeDir: INTAKE_DIR, outputDir: join(DEV, 'dbt') });
  const args = dbt ? ['run-once'] : ['load-ref', '--dir', INTAKE_DIR];
  if (!dbt) env.PEAKET_ANALYTICS_CLICKHOUSE_USER = 'an_intake';
  return runOnce('close-runner', [join(ROOT, 'services/close-runner/dist/main.js'), ...args], env);
}

function startWarehouse(clickhouse, password) {
  const dbt = dbtBin(ROOT);
  if (!dbt) console.warn(`[dev-stack] dbt가 없어 공연 리포트와 파트너 공연 결과를 만들지 않는다. 설치: ${DBT_INSTALL}`);
  keepClosing({
    runClose: async () => {
      if (dbt) await exportOpsRecords();
      return runCloseRunner(password, dbt);
    },
    afterFirstSuccess: async () => {
      if (dbt) await grantReaders({ root: ROOT, exec: clickhouse });
    },
    log: (message) => console.warn(`[dev-stack] ${message}`),
  });
}

// ---------- DB·Valkey 초기화와 스냅샷 복원 ----------

const pgUrl = (user, db, pw) => `postgres://${user}:${pw}@127.0.0.1:${P.postgres}/${db}`;
const demoDbUsers = { identity: 'identity_app', ticket: 'ticket_app', ops: 'ops_app_login', opsPartner: 'ops_partner_login', purchase: 'purchase_app', payment: 'payment_app' };
let pgPassword = '';

const pgPools = new Map();
function pgPool(db) {
  let pool = pgPools.get(db);
  if (!pool) {
    const { Pool } = createRequire(join(ROOT, 'services', 'core-svc', 'package.json'))('pg');
    pool = new Pool({ connectionString: `postgres://postgres:${encodeURIComponent(pgPassword)}@127.0.0.1:${P.postgres}/${db}`, max: 2 });
    pgPools.set(db, pool);
  }
  return pool;
}
async function psql(db, sql, o = {}) {
  const r = await pgPool(db).query(sql);
  if (o.tuples) {
    const row = r.rows[0];
    return row ? String(Object.values(row)[0] ?? '') : '';
  }
  return r;
}
async function psqlValue(db, sql) {
  return (await psql(db, sql, { tuples: true })).trim();
}
/**
 * 좌석맵 파일의 tierPrices는 purchase-svc가 홀드 금액·주문 금액을 계산하는 유일한 출처다.
 * 스냅샷·복사본에 빠진 등급이 있으면 공개 화면 가격과 어긋나 합계 ₩0, 주문 500(tier_price_missing)이 난다.
 * price_tier에 있는 등급 가격 가운데 파일에 없는 것만 채워 넣는다(이미 적힌 값은 건드리지 않는다).
 */
async function syncSeatMapTierPrices() {
  const dir = join(DEV, 'seatmaps');
  if (!has(dir)) return;
  const r = await psql(
    'peaket_demo_core',
    `select e.id::text as event_id, pt.tier_id, pt.price
       from event e join price_tier pt on pt.venue_id = e.venue_id`,
  );
  const byEvent = new Map();
  for (const row of r.rows) {
    const eventId = String(row.event_id);
    const prices = byEvent.get(eventId) ?? {};
    prices[String(row.tier_id)] = Number(row.price);
    byEvent.set(eventId, prices);
  }
  let changed = 0;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const prices = byEvent.get(name.slice(0, -'.json'.length));
    if (!prices) continue;
    const file = join(dir, name);
    let doc;
    try {
      doc = JSON.parse(readText(file));
    } catch {
      continue;
    }
    if (!doc || typeof doc !== 'object') continue;
    const cur = doc.tierPrices && typeof doc.tierPrices === 'object' ? doc.tierPrices : {};
    const next = { ...cur };
    let dirty = false;
    for (const [tier, price] of Object.entries(prices)) {
      if (next[tier] === undefined) {
        next[tier] = price;
        dirty = true;
      }
    }
    if (!dirty) continue;
    doc.tierPrices = next;
    writeFileSync(file, JSON.stringify(doc));
    changed += 1;
  }
  if (changed > 0) console.log(`좌석맵 등급 가격 ${changed}개를 price_tier에 맞게 채웠다`);
}
async function connectValkey() {
  const { createClient } = createRequire(join(ROOT, 'apps', 'web', 'package.json'))('redis');
  const client = createClient({ url: `redis://127.0.0.1:${P.valkey}` });
  client.on('error', () => {});
  await client.connect();
  return client;
}

function ensurePostgresWithPassword(pw) {
  const st = containerState(C.postgres);
  if (st === 'running') return;
  if (st === 'stopped') {
    // 비밀번호가 다르게 만들어졌으면 reset이 필요하다. 지금은 지우지 않고 시작만 한다.
    docker(['start', C.postgres]);
    return;
  }
  docker(['run', '-d', '--name', C.postgres, '-p', `127.0.0.1:${P.postgres}:5432`, '-e', `POSTGRES_PASSWORD=${pw}`, '-e', 'POSTGRES_DB=postgres', 'postgres:18-alpine']);
  for (let i = 0; i < 120; i++) {
    try {
      docker(['exec', C.postgres, 'pg_isready', '-U', 'postgres']);
      return;
    } catch {
      execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 300)']);
    }
  }
  throw new Error('로컬 PostgreSQL이 준비되지 않았다');
}

async function ensureDatabaseInit(pw, demoDatabaseInitSql) {
  const exists = await psqlValue('postgres', "select 1 from pg_database where datname='peaket_demo_core'");
  if (exists === '1') return;
  execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${pw}`, C.postgres, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: demoDatabaseInitSql(pw), encoding: 'utf8' });
}

function runMigration(service, url) {
  execFileSync(process.execPath, ['scripts/migrate.mjs'], {
    cwd: join(ROOT, 'services', service),
    env: { ...process.env, PEAKET_ENV: 'local', NODE_ENV: 'local', PEAKET_MIGRATION_DATABASE_URL: url },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function ensureCoreRoles(pw, demoCoreRolesSql) {
  const exists = await psqlValue('postgres', "select 1 from pg_roles where rolname='core_app_login'");
  if (exists === '1') return;
  execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${pw}`, C.postgres, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: demoCoreRolesSql(pw), encoding: 'utf8' });
}
/** 릴레이와 정비의 계정. 서비스 계정(core_app·ops_app)은 Outbox 표를 고칠 권한이 없다 */
async function ensureRelayRoles(pw, service) {
  const roles = [`${service}_outbox_relay`, `${service}_maintenance`];
  if ((await psqlValue('postgres', `select count(*) from pg_roles where rolname in (${roles.map((r) => `'${r}_login'`).join(', ')})`)) === '2') return;
  const p = String(pw).replaceAll("'", "''");
  const input = roles
    .map((r) => `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}_login') THEN CREATE USER ${r}_login PASSWORD '${p}' NOBYPASSRLS NOSUPERUSER; END IF; END $$; GRANT ${r} TO ${r}_login;`)
    .join('\n');
  execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${pw}`, C.postgres, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8' });
}
async function ensureOpsRoles(pw, demoOpsRolesSql) {
  const exists = await psqlValue('postgres', `select 1 from pg_auth_members m join pg_roles r on r.oid=m.roleid join pg_roles u on u.oid=m.member where r.rolname='ops_app' and u.rolname='${demoDbUsers.ops}'`);
  if (exists === '1') return;
  execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${pw}`, C.postgres, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: demoOpsRolesSql(), encoding: 'utf8' });
}

function restoreSqlDump(db, key) {
  const file = join(SNAP, `db-${key}.sql`);
  if (!has(file)) return false;
  const sql = readText(file);
  execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${pgPassword}`, C.postgres, 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1'], {
    // 뜬 날과 복원하는 날이 달라도 멈추지 않게 손질한다: 없는 일별 파티션 만들기·붓는 표 비우기·마이그레이션 기록 빼기(snapshot-sql.mjs)
    input: prepareSnapshotSql(sql),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return true;
}

async function restoreDumpsIfEmpty() {
  const count = await psqlValue('peaket_demo_core', 'select count(*) from production');
  let restored = 0;
  if (Number(count) === 0) {
    const map = { core: 'peaket_demo_core', identity: 'peaket_demo_identity', purchase: 'peaket_demo_purchase', payment: 'peaket_demo_payment' };
    for (const [key, db] of Object.entries(map)) {
      if (restoreSqlDump(db, key)) restored += 1;
    }
  }
  try {
    const tickets = Number(await psqlValue('peaket_demo_ticket', 'select count(*) from ticket'));
    if (tickets === 0 && restoreSqlDump('peaket_demo_ticket', 'ticket')) restored += 1;
  } catch {
    // ticket 표가 아직 없는 경우(마이그레이션 전)는 건너뛴다
  }
  if (restored > 0) console.log(`시드 스냅샷을 로컬 PostgreSQL에 복원했다(${restored}개 DB)`);
}

function copyBlockFromSnapshot(dump, table) {
  const re = new RegExp(`^COPY public\\.${table} [^\\n]*FROM stdin;\\r?\\n[\\s\\S]*?^\\\\.$`, 'm');
  return re.exec(dump)?.[0] ?? null;
}

async function restoreMissingCoreSeedTables() {
  const dump = readText(join(SNAP, 'db-core.sql'));
  const restored = [];
  for (const table of ['price_tier', 'section', 'seat', 'production_image', 'search_term', 'search_alias']) {
    const count = Number(await psqlValue('peaket_demo_core', `select count(*) from ${table}`));
    if (count > 0) continue;
    const block = copyBlockFromSnapshot(dump, table);
    if (!block) continue;
    execFileSync('docker', ['exec', '-i', '-e', `PGPASSWORD=${pgPassword}`, C.postgres, 'psql', '-U', 'postgres', '-d', 'peaket_demo_core', '-v', 'ON_ERROR_STOP=1'], {
      input: `${block}\n`,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    restored.push(table);
  }
  await psql(
    'peaket_demo_core',
    `update search_document d set poster_image_id = i.id, poster_alt = i.alt
       from production_image i
      where i.production_id = d.production_id and i.kind = 'POSTER'
        and (d.poster_image_id is distinct from i.id or d.poster_alt is distinct from i.alt)`,
  );
  if (restored.length > 0) console.log(`스냅샷의 빈 시드 표를 복원했다: ${restored.join(', ')}`);
}

/**
 * 좌석맵 템플릿과 공연장·아티스트 기본 목록을 다시 넣는다. 마이그레이션도 넣지만(ADR-0611), 새 DB에서는 그 뒤의 스냅샷 복원이 그 표들을 비워 사라진다.
 * 여러 번 넣어도 결과가 같다. 템플릿이 없으면 [템플릿으로 시작]한 좌석맵 저장이 422고, 기본 목록이 없으면 공연 등록의 공연장·아티스트 찾기가 빈다.
 */
function reseedCoreCatalog(url) {
  for (const cli of ['dist/seed/seatmap-templates.cli.js', 'dist/seed/catalog-directory.cli.js']) {
    execFileSync(process.execPath, [cli], {
      cwd: join(ROOT, 'services', 'core-svc'),
      env: { ...process.env, PEAKET_ENV: 'local', NODE_ENV: 'local', PEAKET_DATABASE_URL: url },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
}

/** 빈 Valkey에 스냅샷을 붓는다. 부었으면 true */
function restoreValkeySnapshot() {
  const size = Number(docker(['exec', C.valkey, 'valkey-cli', 'DBSIZE']).trim());
  if (size > 0) return false;
  const file = join(SNAP, 'valkey.rdb');
  if (!has(file)) return false;
  docker(['cp', file, `${C.valkey}:/data/dump.rdb`]);
  docker(['restart', C.valkey]);
  for (let i = 0; i < 60; i++) {
    try {
      if (docker(['exec', C.valkey, 'valkey-cli', 'PING']).trim() === 'PONG') break;
    } catch {
      // 다시 뜨는 중
    }
    execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 250)']);
  }
  const loaded = Number(docker(['exec', C.valkey, 'valkey-cli', 'DBSIZE']).trim());
  console.log(`Valkey RDB에서 키 ${loaded}개를 읽었다`);
  return true;
}

/** 순번 기록 가운데 이번에 쓸 수 없는 것만 지운다(무엇을 남기는지는 queue-state.mjs) */
async function resetQueueRuntimeState(redis, { restored, notYetOpen }) {
  const stale = staleQueueKeys(await redis.keys('q:*'), { restored, notYetOpen });
  if (stale.length > 0) await redis.del(stale);
  return stale.length;
}

function ensureDirs(secretsMod) {
  for (const d of ['logs', 'core-public', 'core-images', 'seatmaps', 'batch-results', 'identity-admin-mail', 'identity-staff-mail', 'notify-mail']) mkdirSync(join(DEV, d), { recursive: true });
  const copy = (src, dest) => {
    if (!has(src)) return;
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    const walk = (from, to) => {
      for (const e of readdirSync(from, { withFileTypes: true })) {
        const a = join(from, e.name);
        const b = join(to, e.name);
        if (e.isDirectory()) {
          mkdirSync(b, { recursive: true });
          walk(a, b);
        } else writeFileSync(b, readFileSync(a));
      }
    };
    walk(src, dest);
  };
  if (!has(join(DEV, 'core-public', 'public')) && has(join(SNAP, 'core-public'))) copy(join(SNAP, 'core-public'), join(DEV, 'core-public'));
  if (!has(join(DEV, 'seatmaps')) || readdirSync(join(DEV, 'seatmaps')).length === 0) copy(join(SNAP, 'seatmaps'), join(DEV, 'seatmaps'));
  void secretsMod;
}

// ---------- 환경값 ----------

function buildEnvs(secretsMod, pgSecrets = loadPgSecrets(), { solapiSim = false, autoAdmission = false } = {}) {
  const { keys, secret } = secretsMod;
  const tossReady = tossTestKeysReady(pgSecrets);
  const schemaIds = join(DEV, 'schema-ids.json');
  writeFileSync(ASN_TABLE_FILE, JSON.stringify(LOCAL_ASN_TABLE));
  writeFileSync(HOLIDAYS_FILE, JSON.stringify(LOCAL_HOLIDAYS));
  return import('../../packages/contracts/dist/avro/index.js').then(({ localSchemaIds }) => {
    writeFileSync(schemaIds, JSON.stringify(localSchemaIds));
    const common = { PEAKET_ENV: 'local', NODE_ENV: 'local', PEAKET_SCHEMA_IDS_FILE: schemaIds, PEAKET_LOG_LEVEL: 'info', PEAKET_LOG_PSEUDONYM_KEY: localKey(keys.dbPassword, 'log-pseudonym'), ...(process.env.PEAKET_SENTRY_DSN ? { PEAKET_SENTRY_DSN: process.env.PEAKET_SENTRY_DSN } : {}) };
    const withOtel = (name) => ({ OTEL_SERVICE_NAME: name });
    const opsLink = { PEAKET_OPS_HTTP_URL: `http://127.0.0.1:${P.opsHttp}` };
    // 처리 기한과 지급일을 셀 때 공휴일을 뺀다
    const holidays = { PEAKET_HOLIDAY_CALENDAR_FILE: HOLIDAYS_FILE };
    const trustLink = { PEAKET_TRUST_GRPC_URL: `127.0.0.1:${P.trustGrpc}` };
    // 관제 명령을 받는 제어 전용 포트. 보내는 쪽(ops-svc)의 주소는 아래 ops에 있다
    const controlHost = { PEAKET_CONTROL_GRPC_HOST: '127.0.0.1' };
    const identitySecret = adaptEnv(secret('demo-identity'));
    delete identitySecret.PEAKET_COOKIE_DOMAIN;
    const identity = {
      ...common,
      ...identitySecret,
      OTEL_SERVICE_NAME: 'identity-svc',
      PORT: String(P.identityHttp),
      PEAKET_MANAGEMENT_PORT: String(P.identityMgmt),
      PEAKET_GRPC_PORT: String(P.identityGrpc),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_ADMIN_MAIL_DIR: join(DEV, 'identity-admin-mail'),
      PEAKET_STAFF_MAIL_DIR: join(DEV, 'identity-staff-mail'),
      PEAKET_CORE_GRPC_URL: `127.0.0.1:${P.coreGrpc}`,
      PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_PURCHASE_GRPC_URL: `127.0.0.1:${P.purchaseGrpc}`,
      PEAKET_TICKET_GRPC_URL: `127.0.0.1:${P.ticketGrpc}`,
      ...trustLink,
      PEAKET_TOKEN_ISSUER: 'https://identity.peaket.example',
      PEAKET_VERIFICATION_PROVIDER: 'test',
      PEAKET_TEST_VERIFICATION_URL: `http://127.0.0.1:${P.mockIdv}/verify`,
      PEAKET_OPS_CONSOLE_ORIGIN: 'http://localhost:3002',
      PEAKET_PARTNER_CONSOLE_ORIGIN: 'http://localhost:3001',
      PEAKET_PUBLIC_ORIGIN: 'http://localhost:3003',
      PEAKET_SCANNER_PWA_ORIGIN: 'http://localhost:3003',
      PEAKET_SCANNER_APPROVAL_URL: 'http://staff.localhost:3000/staff/approve',
      PEAKET_STAFF_INVITATION_URL: 'http://staff.localhost:3000/staff/invitations',
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_LEGAL_ACCESS_SEQ_FILE: join(DEV, 'identity-legal-access-seq'),
      // 파트너 로그인의 사람 확인은 개발용 흉내 창의 토큰을 흉내 검증 서버로 확인한다(ADR-0519). 비밀은 흉내라 고정 글이다
      PEAKET_TURNSTILE_URL: `http://127.0.0.1:${P.mockSiteverify}/turnstile/v0/siteverify`,
      PEAKET_TURNSTILE_SECRET: 'local-simulator',
    };

    // 문자·알림톡은 --solapi-sim일 때만 Solapi 흉내로 보낸다. 켜지 않으면 보내는 곳이 없다
    const solapi = solapiSim ? localSolapiEnv({ simulatorPort: P.solapiSim, coreUrl: `http://127.0.0.1:${P.coreHttp}` }) : undefined;
    const coreSecret = adaptEnv(secret('demo-core'));
    const core = {
      ...common,
      ...coreSecret,
      OTEL_SERVICE_NAME: 'core-svc',
      PORT: String(P.coreHttp),
      PEAKET_MANAGEMENT_PORT: String(P.coreMgmt),
      PEAKET_GRPC_PORT: String(P.coreGrpc),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${P.identityGrpc}`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
      PEAKET_IDENTITY_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/admin.json`,
      // 굿즈 계좌 취소의 재인증 토큰을 확인한다
      PEAKET_IDENTITY_FAN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/fan.json`,
      ...opsLink,
      PEAKET_IMAGE_BASE_URL: IMAGE_ORIGIN,
      PEAKET_IMAGE_GRPC_URL: `127.0.0.1:${P.imageGrpc}`,
      PEAKET_SEATMAP_GRPC_URL: `127.0.0.1:${P.seatmapGrpc}`,
      PEAKET_PUBLIC_FILE_DIR: join(DEV, 'core-public'),
      PEAKET_IMAGE_STORE_DIR: join(DEV, 'core-images'),
      PEAKET_SEATMAP_TEMPLATE_DIR: join(ROOT, 'services', 'core-svc', 'seed', 'seatmap-templates'),
      PEAKET_QUEUE_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_SHOP_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_MERCH_CONSENT_VERSION: '2026-10-30',
      // 현장 수령 교환권의 열쇠. 없으면 교환권이 나오지 않고 파트너의 수령 확인이 503이다. 로컬 전용이라 고정 글이다
      PEAKET_MERCH_VOUCHER_KEY: 'peaket-local-merch-voucher',
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_TICKET_GRPC_URL: `127.0.0.1:${P.ticketGrpc}`,
      PEAKET_PAYMENT_GRPC_ADDR: `127.0.0.1:${P.paymentGrpc}`,
      PEAKET_PAYMENT_HTTP_URL: `http://127.0.0.1:${P.paymentHttp}`,
      PEAKET_PURCHASE_GRPC_ADDR: `127.0.0.1:${P.purchaseGrpc}`,
      PEAKET_PURCHASE_HTTP_URL: `http://127.0.0.1:${P.purchaseHttp}`,
      // 홈 배너·테마를 바꾸면 웹의 홈 캐시를 바로 비운다. 웹(web)에 같은 내부 토큰을 준다
      PEAKET_WEB_INTERNAL_URL: `http://localhost:${P.web}`,
      // 알림 이메일은 보내지 않고 파일로 남긴다(.cache/peaket-dev/notify-mail)
      PEAKET_NOTIFY_MAIL_PROVIDER: 'file',
      PEAKET_NOTIFY_MAIL_DIR: join(DEV, 'notify-mail'),
      ...solapi?.core,
      // 파트너 웹훅: https://webhook.receiver.example/… 로 등록한 주소만 이 PC의 수신 서버로 보낸다(ADR-0728)
      PEAKET_LOCAL_WEBHOOK_RECEIVER: `http://127.0.0.1:${P.webhookReceiver}`,
      ...(tossReady ? { PEAKET_PG_DEFAULT: 'TOSS', PEAKET_PG_FALLBACK: 'none' } : {}),
    };

    const tossPayout = localTossPayoutEnv({ url: `http://127.0.0.1:${P.pgSim}`, secret: keys.pgSim.secretKey });
    const bundleSecret = secret('demo-bundle-env');
    const internalToken = secret('demo-core').PEAKET_INTERNAL_TOKEN;
    const payment = {
      ...common,
      ...withOtel('payment-svc'),
      ...adaptEnv(parseEnvText(bundleSecret['payment-svc.env'])),
      PORT: String(P.paymentHttp),
      PEAKET_MANAGEMENT_PORT: String(P.paymentMgmt),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(P.paymentGrpc),
      // 파트너 정산 경로(정산 계좌·정산서)의 역할 판정과 재인증 확인. 없으면 local은 모두 거절한다
      PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${P.identityGrpc}`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
      PEAKET_IDENTITY_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/admin.json`,
      // 상품 정산 원천(정산 대기 금액·주 계산)과 끝난 회차를 core-svc에서 읽는다. 없으면 대기 금액이 늘 '확인할 수 없음'이다(ADR-0525)
      PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${P.coreHttp}`,
      ...opsLink,
      ...holidays,
      // 같은 카드로 산 계정을 조사 화면이 잇는다
      PEAKET_INV_REF_PAY_KEY: localKey(keys.dbPassword, 'inv-ref-pay'),
      ...controlHost,
      PEAKET_PAYMENT_CONTROL_GRPC_PORT: String(P.paymentControl),
      PEAKET_WEB_ORIGIN: 'http://localhost:3000',
      PEAKET_PG_SIM_URL: `http://127.0.0.1:${P.pgSim}`,
      ...(tossReady
        ? {
            PEAKET_PG_TOSS_SECRET_KEY: pgSecrets.PEAKET_PG_TOSS_SECRET_KEY,
            PEAKET_PG_TOSS_CLIENT_KEY: pgSecrets.PEAKET_PG_TOSS_CLIENT_KEY,
            ...(pgSecrets.PEAKET_PG_TOSS_URL ? { PEAKET_PG_TOSS_URL: pgSecrets.PEAKET_PG_TOSS_URL } : {}),
            ...(pgSecrets.PEAKET_PG_TOSS_CALLS_PER_SECOND ? { PEAKET_PG_TOSS_CALLS_PER_SECOND: pgSecrets.PEAKET_PG_TOSS_CALLS_PER_SECOND } : {}),
            PEAKET_PG_DEFAULT: 'TOSS',
          }
        : { PEAKET_PG_DEFAULT: 'SIMULATOR' }),
      // 매표소 단말기 결제(ADR-0648)는 토스 시험 키가 있어도 늘 흉내 서버로 받는다. 매출이 들어가는 결제사만 온라인과 맞춘다
      PEAKET_PG_ONSITE_URL: `http://127.0.0.1:${P.pgSim}`,
      PEAKET_PG_ONSITE_SECRET_KEY: keys.pgSim.secretKey,
      PEAKET_PG_ONSITE_CHANNEL: tossReady ? 'TOSS' : 'SIMULATOR',
      ...(tossReady ? localPortoneEnv(pgSecrets, { url: `http://127.0.0.1:${P.pgSim}`, secret: keys.pgSim.secretKey }) : {}),
      ...tossPayout.payment,
      ...localVirtualAccountEnv({ secret: keys.pgSim.secretKey }),
      PEAKET_PG_FALLBACK: 'none',
      // 배상금은 실제 지급대행이 없어 흉내로 접수한다(ADR-0317 결정 7). 없으면 배상 계좌 입력이 늘 503이다
      PEAKET_COMPENSATION_TRANSFER_MODE: 'fake',
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_INTERNAL_TOKEN: internalToken,
    };
    const purchase = {
      ...common,
      ...withOtel('purchase-svc'),
      ...adaptEnv(parseEnvText(bundleSecret['purchase-svc.env'])),
      PORT: String(P.purchaseHttp),
      PEAKET_MANAGEMENT_PORT: String(P.purchaseMgmt),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(P.purchaseGrpc),
      PEAKET_PAYMENT_GRPC_ADDR: `127.0.0.1:${P.paymentGrpc}`,
      PEAKET_PAYMENT_HTTP_URL: `http://127.0.0.1:${P.paymentHttp}`,
      PEAKET_IDENTITY_GRPC_ADDR: `127.0.0.1:${P.identityGrpc}`,
      PEAKET_IDENTITY_FAN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/fan.json`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
      PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${P.coreHttp}`,
      ...opsLink,
      ...holidays,
      ...controlHost,
      PEAKET_PURCHASE_CONTROL_GRPC_PORT: String(P.purchaseControl),
      PEAKET_QUEUE_GRPC_ADDR: `127.0.0.1:${P.queueGrpc}`,
      PEAKET_SEATMAP_DIR: join(DEV, 'seatmaps'),
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      // 홀드 시도 기록(telemetry.purchase). 없으면 좌석 경합과 첫 홀드가 모두 0으로 집계된다
      PEAKET_TELEMETRY_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_INTERNAL_TOKEN: internalToken,
    };
    // 매표소 요청의 기기 증명은 스캐너 앱이 부른 주소로 견준다(ADR-0648)
    purchase.PEAKET_SCANNER_API_ORIGIN = `http://localhost:${P.scanner}`;
    // 발권 거절 도구가 이 사이에 선다(dev-ticket-issue.mjs)
    purchase.PEAKET_TICKET_GRPC_ADDR = `127.0.0.1:${P.ticketRelay}`;
    const ticket = {
      ...common,
      ...adaptEnv(secret('demo-ticket')),
      OTEL_SERVICE_NAME: 'ticket-svc',
      PORT: String(P.ticketHttp),
      PEAKET_MANAGEMENT_PORT: String(P.ticketMgmt),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(P.ticketGrpc),
      PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${P.identityGrpc}`,
      PEAKET_IDENTITY_FAN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/fan.json`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
      PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_PUBLIC_ORIGIN: 'http://localhost:3003',
      PEAKET_SCANNER_PWA_ORIGIN: 'http://localhost:3003',
      ...opsLink,
      PEAKET_TRANSFER_REF_SECRET: 'peaket-local-transfer-ref-secret',
      PEAKET_INTERNAL_TOKEN: internalToken,
    };
    const opsSecret = adaptEnv(secret('demo-ops'));
    // 명령 6 '몰릴 때 순번 나눠 주기': ops-svc가 엣지 대역의 쓰기 함수를 부르고, 엣지 대역과 queue-svc가 도착 시각 서명 키를 나눠 갖는다(ADR-0659)
    const arrivalKey = `dev:${randomBytes(32).toString('base64url')}`;
    const localEdge = { PEAKET_ENV: 'local', PEAKET_WEB_ORIGIN: 'http://localhost:3000', PEAKET_ARRIVAL_COOKIE_KEY: arrivalKey };
    const ops = {
      ...common,
      ...opsSecret,
      PEAKET_ENTRY_MODE_WRITER_FUNCTION: 'arn:aws:lambda:ap-northeast-2:000000000000:function:peaket-edge-flag-writer-mode:live',
      PEAKET_LAMBDA_ENDPOINT: `http://127.0.0.1:${P.localEdge}`,
      OTEL_SERVICE_NAME: 'ops-svc',
      PORT: String(P.opsHttp),
      PEAKET_MANAGEMENT_PORT: String(P.opsMgmt),
      PEAKET_PROMETHEUS_URL: PROMETHEUS_URL,
      // 경보 받는 곳. T-30분 점검의 온콜 시험이 여기로 시험 경보를 보낸다(dev-readiness.mjs)
      PEAKET_ALERT_WEBHOOK_PORT: String(P.opsAlertInbox),
      PEAKET_ALERT_WEBHOOK_TOKEN: randomBytes(32).toString('base64url'),
      PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${P.identityGrpc}`,
      PEAKET_IDENTITY_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/admin.json`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
      PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_CORE_GRPC_URL: `127.0.0.1:${P.coreGrpc}`,
      PEAKET_PURCHASE_HTTP_URL: `http://127.0.0.1:${P.purchaseHttp}`,
      PEAKET_PURCHASE_GRPC_ADDR: `127.0.0.1:${P.purchaseGrpc}`,
      PEAKET_QUEUE_HTTP_URL: `http://127.0.0.1:${P.queueHttp}`,
      PEAKET_QUEUE_GRPC_URL: `127.0.0.1:${P.queueGrpc}`,
      PEAKET_QUEUE_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_PAYMENT_HTTP_URL: `http://127.0.0.1:${P.paymentHttp}`,
      PEAKET_PAYMENT_GRPC_ADDR: `127.0.0.1:${P.paymentGrpc}`,
      PEAKET_TICKET_GRPC_URL: `127.0.0.1:${P.ticketGrpc}`,
      ...trustLink,
      PEAKET_QUEUE_CONTROL_GRPC_ADDRS: `127.0.0.1:${P.queueControl}`,
      PEAKET_ADMISSION_CONTROL_GRPC_ADDRS: `127.0.0.1:${P.admissionControl}`,
      PEAKET_PURCHASE_CONTROL_GRPC_ADDRS: `127.0.0.1:${P.purchaseControl}`,
      PEAKET_PAYMENT_CONTROL_GRPC_ADDRS: `127.0.0.1:${P.paymentControl}`,
      PEAKET_REAUTH_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_TENANT_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
      // 파트너 판매 현황(판매·대기 누적)과 관제 위젯
      PEAKET_RT_CLICKHOUSE_URL: CLICKHOUSE_URL,
      PEAKET_RT_CLICKHOUSE_USER: 'an_rt_reader',
      PEAKET_RT_CLICKHOUSE_PASSWORD: keys.clickhousePassword,
      // 확정 집계: 공연 리포트(대시보드 [종료 후])와 파트너 판매 요약. 계정은 모듈마다 자기 읽기 사용자를 쓴다
      PEAKET_ANALYTICS_CLICKHOUSE_URL: CLICKHOUSE_URL,
      PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD: keys.clickhousePassword,
      PEAKET_ANALYTICS_REPORT_DIR: REPORT_DIR,
      // 분석 도우미: 실제 AI를 부르지 않고 정해 둔 답을 주는 흉내로 돈다. 관제에서 총괄 책임자가 [설정]에서 켠다
      PEAKET_ANALYSIS_ASSISTANT: 'rehearsal',
      PEAKET_ASSISTANT_CLICKHOUSE_PASSWORD: keys.clickhousePassword,
      PEAKET_ANALYTICS_INTAKE_DIR: INTAKE_DIR,
      ...holidays,
      ...investigationOpsEnv({ root: ROOT, clickhouse: CLICKHOUSE_URL, password: keys.clickhousePassword }),
      ...fileStorageEnv(`http://127.0.0.1:${P.fileStore}`),
      ...blockListEnv(`http://127.0.0.1:${P.localEdge}`),
      ...auditEnv({ seed: keys.dbPassword, dir: DEV }),
      ...errorsEnv(`http://127.0.0.1:${P.errors}`),
    };
    const invIngest = investigationIngestEnv({ common, kafka: `127.0.0.1:${P.kafka}`, clickhouse: CLICKHOUSE_URL, password: keys.clickhousePassword, adminPort: P.invIngestMgmt, identityGrpc: `127.0.0.1:${P.identityGrpc}`, datesFile: EVENT_DATES_FILE, asnFile: ASN_TABLE_FILE });
    const analyticsIngest = ingestEnv({ common, kafka: `127.0.0.1:${P.kafka}`, clickhouse: CLICKHOUSE_URL, password: keys.clickhousePassword, adminPort: P.analyticsIngestMgmt });
    // 좌석 판매·결제·주문·대기열 사건을 Kafka에서 읽어 실시간 표에 싣는다. 없으면 파트너 판매 현황이 늘 0이다
    const opsRt = {
      ...common,
      OTEL_SERVICE_NAME: 'ops-rt',
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_TELEMETRY_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_RT_CLICKHOUSE_URL: CLICKHOUSE_URL,
      PEAKET_RT_CLICKHOUSE_USER: 'rt_writer',
      PEAKET_RT_CLICKHOUSE_PASSWORD: keys.clickhousePassword,
      PEAKET_RT_CLICKHOUSE_TOPOLOGY: 'single',
      PEAKET_ADMIN_PORT: String(P.opsRtMgmt),
    };
    const admission = {
      ...common,
      ...withOtel('admission-ctrl'),
      ...adaptEnv(parseEnvText(bundleSecret['admission-ctrl.env'])),
      PORT: String(P.admissionHttp),
      PEAKET_MANAGEMENT_PORT: String(P.admissionMgmt),
      ...controlHost,
      PEAKET_ADMISSION_CONTROL_GRPC_PORT: String(P.admissionControl),
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_BATCH_RESULT_DIR: join(DEV, 'batch-results'),
      PEAKET_QUEUE_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      // 자동 입장 조절은 시연 중에 입장 수가 저절로 바뀌어 평소에는 끈다(ADR-0728). 소진 경보로 줄어드는 것을 볼 때만 켠다(dev-slo-burn.mjs)
      ...(autoAdmission ? { PEAKET_PROMETHEUS_URL: PROMETHEUS_URL } : {}),
      PEAKET_INTERNAL_TOKEN: internalToken,
    };
    const queue = {
      ...common,
      ...withOtel('queue-svc'),
      ...adaptEnv(parseEnvText(bundleSecret['queue-svc.env'])),
      PORT: String(P.queueHttp),
      PEAKET_ARRIVAL_COOKIE_KEY: arrivalKey,
      PEAKET_MANAGEMENT_PORT: String(P.queueMgmt),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(P.queueGrpc),
      PEAKET_QUEUE_REDIS_URL: `redis://127.0.0.1:${P.valkey}`,
      PEAKET_WEB_ORIGIN: 'http://localhost:3000',
      PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${P.identityGrpc}`,
      ...opsLink,
      ...trustLink,
      ...controlHost,
      PEAKET_QUEUE_CONTROL_GRPC_PORT: String(P.queueControl),
      PEAKET_ASN_TABLE_FILE: ASN_TABLE_FILE,
      // 입장 확정 전에 1인 한도를 다 쓴 사람을 가른다. 없으면 자리에 들어간 뒤 좌석을 고를 때에야 막힌다
      PEAKET_PURCHASE_GRPC_ADDR: `127.0.0.1:${P.purchaseGrpc}`,
      // 차례 임박 웹 푸시(ADR-0533)
      PEAKET_CORE_GRPC_URL: `127.0.0.1:${P.coreGrpc}`,
      PEAKET_BATCH_RESULT_DIR: join(DEV, 'batch-results'),
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_TELEMETRY_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_INTERNAL_TOKEN: internalToken,
    };
    const trustRules = join(DEV, 'trust-rules.json');
    writeFileSync(trustRules, JSON.stringify(localTrustRules(secretsMod.DEMO_TRUST_RULES)));
    // 봇 위험 판정. 판정 규칙은 데모용 합성 값이고 기기 신호만 느슨하다(dev-settings.mjs)
    const trust = {
      ...common,
      ...adaptEnv(secret('demo-trust')),
      OTEL_SERVICE_NAME: 'trust-svc',
      PORT: String(P.trustHttp),
      PEAKET_MANAGEMENT_PORT: String(P.trustMgmt),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(P.trustGrpc),
      PEAKET_TRUST_RULES_FILE: trustRules,
      PEAKET_ASN_TABLE_FILE: ASN_TABLE_FILE,
      // identity-svc와 같은 열쇠여야 조사 화면이 판정과 로그인을 같은 기기로 잇는다
      PEAKET_INV_REF_DEVICE_KEY: identity.PEAKET_INV_REF_DEVICE_KEY,
      // 팬 웹 추가 검증의 사람 확인도 흉내 창의 토큰을 흉내 검증 서버로 확인한다. 비밀이 없으면 늘 '검증 보류'라 제출이 503이다
      PEAKET_TURNSTILE_URL: `http://127.0.0.1:${P.mockSiteverify}/turnstile/v0/siteverify`,
      PEAKET_TURNSTILE_SECRET: 'local-simulator',
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      // 봇 판정 기록(telemetry.trust-verdicts)
      PEAKET_TELEMETRY_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
    };
    // 좌석 변경을 브라우저로 보내는 실시간 서버. 입장 토큰 발급자와 좌석맵 폴더는 purchase-svc와 같아야 한다
    const realtime = {
      ...common,
      ...adaptEnv(secret('demo-realtime')),
      OTEL_SERVICE_NAME: 'realtime-gw',
      PORT: String(P.realtimeHttp),
      PEAKET_MANAGEMENT_PORT: String(P.realtimeMgmt),
      PEAKET_WEB_ORIGIN: 'http://localhost:3000',
      PEAKET_ADMISSION_ISSUER: purchase.PEAKET_ADMISSION_ISSUER,
      PEAKET_SEATMAP_DIR: purchase.PEAKET_SEATMAP_DIR,
      PEAKET_PURCHASE_HTTP_URL: `http://127.0.0.1:${P.purchaseHttp}`,
      PEAKET_INTERNAL_TOKEN: internalToken,
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
    };
    const relay = {
      ...purchase,
      OTEL_SERVICE_NAME: 'purchase-relay',
      PEAKET_POD: 'purchase-relay',
      PEAKET_MANAGEMENT_PORT: String(P.relayMgmt),
      PEAKET_RELAY_MANAGEMENT_PORT: String(P.relayMgmt),
    };
    delete relay.PEAKET_GRPC_PORT;
    delete relay.PEAKET_PURCHASE_CONTROL_GRPC_PORT;
    // 로그인·계정 사건과 광고 수신 동의 사건을 Outbox 표에서 Kafka로 낸다. 없으면 새 기기 로그인과 동의 처리 결과 알림이 오지 않는다(ADR-0618)
    const identityRelay = {
      ...identity,
      OTEL_SERVICE_NAME: 'identity-relay',
      PEAKET_POD: 'identity-relay',
      PEAKET_OUTBOX_DATABASE_URL: identity.PEAKET_DATABASE_URL,
      PEAKET_MAINTENANCE_DATABASE_URL: identity.PEAKET_DATABASE_URL,
      PEAKET_MANAGEMENT_PORT: String(P.identityRelayMgmt),
    };
    delete identityRelay.PEAKET_GRPC_PORT;
    // 결제 사건(trade.payments)과 정산 사건(trade.settlements)을 Outbox 표에서 Kafka로 낸다. 없으면 결제 결과 반영이 늦고 판매 금액이 0이며 정산 알림이 오지 않는다(ADR-0517)
    const paymentRelay = {
      ...payment,
      OTEL_SERVICE_NAME: 'payment-relay',
      PEAKET_POD: 'payment-relay',
      PEAKET_OUTBOX_DATABASE_URL: payment.PEAKET_DATABASE_URL,
      PEAKET_MAINTENANCE_DATABASE_URL: payment.PEAKET_DATABASE_URL,
      PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_MANAGEMENT_PORT: String(P.paymentRelayMgmt),
    };
    delete paymentRelay.PEAKET_GRPC_PORT;
    delete paymentRelay.PEAKET_PAYMENT_CONTROL_GRPC_PORT;
    // 발권·무효·입장 스캔 사건을 Outbox 표에서 Kafka로 낸다. 없으면 관제와 웨어하우스의 발권 수가 0이고, 앞으로 쓸 Outbox 칸도 만들어지지 않는다(ADR-0670)
    const ticketRelay = {
      ...ticket,
      OTEL_SERVICE_NAME: 'ticket-relay',
      PEAKET_POD: 'ticket-relay',
      PEAKET_OUTBOX_DATABASE_URL: ticket.PEAKET_DATABASE_URL,
      PEAKET_MAINTENANCE_DATABASE_URL: ticket.PEAKET_DATABASE_URL,
      PEAKET_MANAGEMENT_PORT: String(P.ticketRelayMgmt),
    };
    delete ticketRelay.PEAKET_GRPC_PORT;
    // 굿즈 환급·반품의 뒷일과 CS 접수 사건을 돌린다. 없으면 확인한 반품이 환급되지 않고 문의·분쟁이 CS 처리함에 오지 않는다(ADR-0628)
    const coreRelay = {
      ...core,
      OTEL_SERVICE_NAME: 'core-relay',
      PEAKET_POD: 'core-relay',
      PEAKET_OUTBOX_DATABASE_URL: pgUrl('core_outbox_relay_login', 'peaket_demo_core', keys.dbPassword),
      PEAKET_MAINTENANCE_DATABASE_URL: pgUrl('core_maintenance_login', 'peaket_demo_core', keys.dbPassword),
      PEAKET_MANAGEMENT_PORT: String(P.coreRelayMgmt),
      PEAKET_ANALYTICS_INTAKE_DIR: INTAKE_DIR,
    };
    delete coreRelay.PEAKET_GRPC_PORT;
    // 설정형 관제 명령(로그 레벨·비핵심 기능 끄기 등)을 Outbox 표에서 Kafka로 낸다. 없으면 명령이 '보냄 · 전파 대기'에 머문다(F-02-5)
    const opsRelay = {
      ...common,
      OTEL_SERVICE_NAME: 'ops-relay',
      PEAKET_POD: 'ops-relay',
      PEAKET_KAFKA_BROKERS: `127.0.0.1:${P.kafka}`,
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_OUTBOX_DATABASE_URL: pgUrl('ops_outbox_relay_login', 'peaket_demo_ops', keys.dbPassword),
      PEAKET_MAINTENANCE_DATABASE_URL: pgUrl('ops_maintenance_login', 'peaket_demo_ops', keys.dbPassword),
      PEAKET_MANAGEMENT_PORT: String(P.opsRelayMgmt),
    };

    const pgSimulator = {
      ...common,
      PG_SIMULATOR_SECRET_KEY: secret('demo-pg-simulator').PG_SIMULATOR_SECRET_KEY,
      PG_SIMULATOR_PORT: String(P.pgSim),
      PG_SIMULATOR_HOST: '127.0.0.1',
      ...tossPayout.simulator,
    };
    const mockIdv = {
      ...common,
      PEAKET_TEST_VERIFICATION_SECRET: secret('demo-idv').PEAKET_TEST_VERIFICATION_SECRET,
      PEAKET_TEST_VERIFICATION_RETURN_URL: 'http://localhost:3000/verify/return,http://staff.localhost:3000/verify/return',
    };
    const gatewayBase = {
      PEAKET_ENV: 'local',
      PEAKET_IDENTITY_HTTP: `http://127.0.0.1:${P.identityHttp}`,
      PEAKET_FAN_TOKEN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/fan.json`,
      PEAKET_TOKEN_ISSUER: 'https://identity.peaket.example',
      PEAKET_PURCHASE_HTTP: `http://127.0.0.1:${P.purchaseHttp}`,
      PEAKET_QUEUE_HTTP: `http://127.0.0.1:${P.queueHttp}`,
      PEAKET_LOCAL_EDGE_HTTP: `http://127.0.0.1:${P.localEdge}`,
      PEAKET_TICKET_HTTP: `http://127.0.0.1:${P.ticketHttp}`,
      PEAKET_CORE_HTTP: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_REALTIME_HTTP: `http://127.0.0.1:${P.realtimeHttp}`,
      PEAKET_MOCK_HTTP: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_LOCAL_VIEWER_NETWORKS_FILE: networksFileOf(ROOT),
    };
    const gatewayWeb = { ...gatewayBase, PEAKET_WEB_ORIGIN: 'http://localhost:3000' };
    const gatewayQueue = { ...gatewayBase, PEAKET_WEB_ORIGIN: 'http://localhost:3000' };
    const gatewayStaff = {
      ...gatewayBase,
      PEAKET_STAFF_WEB_ORIGIN: 'http://staff.localhost:3000',
      PEAKET_STAFF_TOKEN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/staff.json`,
      NEXT_PUBLIC_STAFF_API_ORIGIN: `http://localhost:${P.staffGateway}`,
    };
    const oidcSecrets = secret('demo-web');
    const web = {
      ...common,
      NODE_ENV: 'development',
      PEAKET_WEB_ORIGIN: 'http://localhost:3000',
      PEAKET_STAFF_WEB_ORIGIN: 'http://staff.localhost:3000',
      PEAKET_DEV_STAFF_GATEWAY_ORIGIN: `http://localhost:${P.staffGateway}`,
      PEAKET_STAFF_TOKEN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/staff.json`,
      PEAKET_WEB_AUTH_SECRET: keys.webAuthSecret,
      PEAKET_INTERNAL_TOKEN: internalToken,
      PEAKET_IDENTITY_GRPC: `127.0.0.1:${P.identityGrpc}`,
      PEAKET_TOKEN_ISSUER: 'https://identity.peaket.example',
      PEAKET_FAN_TOKEN_JWKS_URL: `http://127.0.0.1:${P.identityHttp}/internal/jwks/fan.json`,
      PEAKET_OIDC_KAKAO_CLIENT_ID: 'peaket-kakao-client',
      PEAKET_OIDC_KAKAO_CLIENT_SECRET: oidcSecrets.PEAKET_OIDC_KAKAO_CLIENT_SECRET,
      PEAKET_OIDC_KAKAO_ISSUER: `http://127.0.0.1:${P.oidc}/kakao`,
      PEAKET_OIDC_NAVER_CLIENT_ID: 'peaket-naver-client',
      PEAKET_OIDC_NAVER_CLIENT_SECRET: oidcSecrets.PEAKET_OIDC_NAVER_CLIENT_SECRET,
      PEAKET_OIDC_NAVER_ISSUER: `http://127.0.0.1:${P.oidc}/naver`,
      PEAKET_OIDC_GOOGLE_CLIENT_ID: 'peaket-google-client',
      PEAKET_OIDC_GOOGLE_CLIENT_SECRET: oidcSecrets.PEAKET_OIDC_GOOGLE_CLIENT_SECRET,
      PEAKET_OIDC_GOOGLE_ISSUER: `http://127.0.0.1:${P.oidc}/google`,
      PEAKET_API_ORIGIN: `http://localhost:${P.gatewayWeb}`,
      NEXT_PUBLIC_API_ORIGIN: `http://localhost:${P.gatewayWeb}`,
      NEXT_PUBLIC_QUEUE_ORIGIN: `http://localhost:${P.gatewayWeb}`,
      NEXT_PUBLIC_QUEUE_FILES_ORIGIN: `http://localhost:${P.gatewayWeb}`,
      PEAKET_DEV_STATIC_ORIGIN: `http://localhost:${P.gatewayWeb}`,
      PEAKET_DEV_QUEUE_ROOM_ORIGIN: 'http://localhost:3004',
      // 토스·포트원 시험 키가 있어도 흉내 결제사로 결제하는 회차가 있다(LOCAL_SIMULATOR_EVENT_ID, dev-event.mjs)
      NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY: LOCAL_VAPID_PUBLIC_KEY,
      NEXT_PUBLIC_PEAKET_PG_SIMULATOR: '1',
      PEAKET_PG_SIM_URL: `http://127.0.0.1:${P.pgSim}`,
      PEAKET_PG_SIM_SECRET_KEY: keys.pgSim.secretKey,
      PEAKET_CSP_ORIGINS: JSON.stringify({
        api: `http://localhost:${P.gatewayWeb}`,
        staffApi: `http://localhost:${P.staffGateway}`,
        img: IMAGE_ORIGIN,
        queue: `http://localhost:${P.gatewayWeb}`,
        queueFiles: `http://localhost:${P.gatewayWeb}`,
      }),
    };
    const queueRoom = {
      VITE_PEAKET_VAPID_PUBLIC_KEY: LOCAL_VAPID_PUBLIC_KEY,
      PEAKET_DEV_STATIC_ORIGIN: `http://localhost:${P.gatewayQueue}`,
      VITE_PEAKET_API_ORIGIN: `http://localhost:${P.gatewayQueue}`,
      VITE_PEAKET_QUEUE_ORIGIN: `http://localhost:${P.gatewayQueue}`,
      VITE_PEAKET_QUEUE_FILES_ORIGIN: `http://localhost:${P.gatewayQueue}`,
    };
    const mockOidc = {
      // 웹 로컬 로그인으로 시드 팬 계정(지민·하늘)에 그대로 들어가게 제공자 사용자를 맞춘다
      PEAKET_MOCK_OIDC_USERS: JSON.stringify({
        kakao: { sub: 'demo-kakao-jimin', email: 'jimin@example.test' },
        google: { sub: 'demo-google-haneul', email: 'haneul@example.test' },
      }),
    };
    const partnerGateway = {
      PEAKET_ENV: 'local',
      PEAKET_IDENTITY_HTTP: `http://127.0.0.1:${P.identityHttp}`,
      PEAKET_CORE_HTTP: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_OPS_HTTP: `http://127.0.0.1:${P.opsHttp}`,
      PEAKET_PAYMENT_HTTP: `http://127.0.0.1:${P.paymentHttp}`,
      PEAKET_TICKET_HTTP: `http://127.0.0.1:${P.ticketHttp}`,
      PEAKET_PURCHASE_HTTP: `http://127.0.0.1:${P.purchaseHttp}`,
      PEAKET_PARTNER_APP_ORIGIN: `http://localhost:${P.partner}`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
    };
    const partner = {
      ...common,
      NODE_ENV: 'development',
      PEAKET_ENV: 'local',
      NEXT_PUBLIC_PARTNER_API_ORIGIN: `http://localhost:${P.partnerGateway}`,
      NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: secret('demo-partner').NEXT_SERVER_ACTIONS_ENCRYPTION_KEY,
      NEXT_TELEMETRY_DISABLED: '1',
    };
    const consoleHost = {
      ...common,
      NODE_ENV: 'development',
      PEAKET_ENV: 'local',
      PEAKET_OPS_API_ORIGIN: `http://localhost:${P.consoleHost}`,
      PEAKET_OPS_PROXY_TARGET: `http://127.0.0.1:${P.opsHttp}`,
      PEAKET_IDENTITY_PROXY_TARGET: `http://127.0.0.1:${P.identityHttp}`,
      PEAKET_CORE_PROXY_TARGET: `http://127.0.0.1:${P.coreHttp}`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
      PEAKET_SCANNER_ORIGIN: `http://localhost:${P.scanner}`,
      PEAKET_CONSOLE_BUILD: 'single',
    };
    const scanner = {
      ...common,
      NODE_ENV: 'development',
      VITE_SCANNER_API_ORIGIN: `http://localhost:${P.scanner}`,
      VITE_SCANNER_LIVE: '1',
      PEAKET_SCANNER_PROXY_TARGET: `http://127.0.0.1:${P.scannerGateway}`,
    };
    const scannerGateway = {
      PEAKET_ENV: 'local',
      PEAKET_IDENTITY_HTTP: `http://127.0.0.1:${P.identityHttp}`,
      PEAKET_TICKET_HTTP: `http://127.0.0.1:${P.ticketHttp}`,
      PEAKET_PURCHASE_HTTP: `http://127.0.0.1:${P.purchaseHttp}`,
      PEAKET_IDENTITY_ISSUER: 'https://identity.peaket.example',
    };
    return { identity, core, payment, purchase, ticket, ops, opsRt, analyticsIngest, invIngest, admission, queue, trust, realtime, relay, identityRelay, paymentRelay, ticketRelay, coreRelay, opsRelay, pgSimulator, mockIdv, localEdge, gatewayWeb, gatewayQueue, partnerGateway, scannerGateway, gatewayStaff, web, queueRoom, partner, consoleHost, scanner, mockOidc, ...(solapi ? { solapiSim: solapi.simulator } : {}) };
  });
}

// ---------- 프로세스 관리 ----------

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function savePids(list) {
  mkdirSync(DEV, { recursive: true });
  // 죽은 PID를 남겨 두면 다음 down이 같은 번호를 쓰는 다른 프로세스를 죽일 수 있다
  writeFileSync(PIDS_FILE, JSON.stringify(list.filter((e) => alive(e.pid)).map(({ name, pid, log }) => ({ name, pid, log })), null, 2));
}
function readPids() {
  try {
    return JSON.parse(readText(PIDS_FILE));
  } catch {
    return [];
  }
}
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    } catch {
      // 이미 없다
    }
  }
  try {
    process.kill(pid);
  } catch {
    // 이미 없다
  }
}
function stopTracked() {
  const pids = readPids();
  for (const e of pids.reverse()) killTree(e.pid);
  rmSync(PIDS_FILE, { force: true });
  return pids.length;
}
function readStackPid() {
  try {
    const pid = Number(readText(STACK_FILE).trim());
    return Number.isSafeInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}
const ownsStack = () => readStackPid() === process.pid;
function writeStackPid() {
  mkdirSync(DEV, { recursive: true });
  writeFileSync(STACK_FILE, String(process.pid));
}
function clearStackPid() {
  try {
    if (ownsStack()) rmSync(STACK_FILE, { force: true });
  } catch {
    // 이미 없다
  }
}
/**
 * 이 스크립트의 다른 up 인스턴스(감시자 포함)를 트리째 내린다.
 * 이전 인스턴스의 감시자가 살아남아 옛 환경값·옛 코드로 서비스를 다시 띄우고 포트를 차지하는 것을 막는다.
 */
function stopOtherStacks() {
  const killed = new Set();
  const recorded = readStackPid();
  if (recorded && recorded !== process.pid && alive(recorded)) {
    killTree(recorded);
    killed.add(recorded);
  }
  let pids = [];
  try {
    if (process.platform === 'win32') {
      const cmd = `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*dev-stack.mjs*' -and $_.ProcessId -ne ${process.pid} } | Select-Object -ExpandProperty ProcessId`;
      const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true });
      pids = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map(Number);
    } else {
      const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
      pids = out
        .split(/\r?\n/)
        .filter((l) => l.includes('dev-stack.mjs') && !l.trim().startsWith(`${process.pid} `))
        .map((l) => Number(l.trim().split(/\s+/)[0]));
    }
  } catch {
    pids = [];
  }
  for (const pid of pids) {
    if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || killed.has(pid)) continue;
    if (!alive(pid)) continue;
    killTree(pid);
    killed.add(pid);
  }
  return killed.size;
}

const OS_ENV_KEYS = ['PATH', 'Path', 'SystemRoot', 'COMSPEC', 'ComSpec', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL'];
const osEnv = () => Object.fromEntries(OS_ENV_KEYS.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
const children = [];
let stopping = false;
function start(name, cmd, args, o = {}) {
  mkdirSync(LOGS, { recursive: true });
  const log = join(LOGS, `${name}.log`);
  const fd = openSync(log, 'a');
  const child = spawn(cmd, args, { cwd: o.cwd ?? ROOT, env: { ...osEnv(), ...(o.env ?? {}) }, stdio: ['ignore', fd, fd], windowsHide: true });
  closeSync(fd);
  child.once('exit', (code, signal) => {
    if (!stopping && code !== 0) console.error(`[dev-stack] ${name}가 끝났다(code=${code}, signal=${signal ?? ''}) → ${log}`);
  });
  const entry = { name, pid: child.pid, log, child };
  children.push(entry);
  return entry;
}
function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const c of [...children].reverse()) killTree(c.pid);
  children.length = 0;
}

/** 소스 폴더를 감시하다 파일이 정말 바뀌면(읽기만 한 것은 뺀다, source-watch.mjs) 그 서비스만 tsc로 다시 굽고 프로세스를 재시작한다(서비스별 tsc --watch를 여러 개 띄우지 않는다). */
const watchers = [];
/** 지금 다시 굽고 있는 서비스 수(T-30분 점검의 '진행 중 배포') */
let rebuildingCount = 0;

function startWatch(name, dir, env, opts = {}) {
  const cwd = join(ROOT, dir);
  const main = opts.entry === 'relay' ? 'dist/relay.js' : (opts.main ?? 'dist/main.js');
  const args = opts.plain ? [main] : ['--import', '@peaket/platform/telemetry/register', main];
  let current = start(name, process.execPath, args, { cwd, env });
  if (opts.noWatch) return;
  const src = join(cwd, 'src');
  if (!has(src)) return;
  const tsc = join(cwd, 'node_modules', 'typescript', 'bin', 'tsc');
  if (!has(tsc)) return;
  let building = false;
  let pending = false;
  let workers = [];
  const startWorkers = () => {
    workers = [
      start(`${name}-seatmap-worker`, process.execPath, ['dist/seatmap-worker/main.js'], {
        cwd,
        env: { PEAKET_ENV: 'local', NODE_ENV: 'local', PEAKET_GRPC_HOST: '127.0.0.1', PEAKET_GRPC_PORT: String(P.seatmapGrpc), PEAKET_LOG_LEVEL: 'info' },
      }),
      // 이미지 처리는 S3 대신 core-svc와 같은 폴더를 보는 대역이다. 처리 코드는 core-svc dist의 것이라 함께 다시 띄운다
      start(`${name}-image-worker`, process.execPath, [join(ROOT, 'tools/local/local-image-worker.mjs'), String(P.imageGrpc), env.PEAKET_IMAGE_STORE_DIR, String(P.imageHttp)], { env: { PEAKET_ENV: 'local' } }),
    ];
  };
  const drop = (entry) => {
    killTree(entry.pid);
    const idx = children.indexOf(entry);
    if (idx >= 0) children.splice(idx, 1);
  };
  const rebuild = () => {
    if (stopping) return;
    if (!ownsStack()) {
      stopAll();
      return;
    }
    if (building) {
      pending = true;
      return;
    }
    building = true;
    rebuildingCount += 1;
    const out = openSync(join(LOGS, `${name}-build.log`), 'w');
    const b = spawn(process.execPath, [tsc, '-p', 'tsconfig.build.json', '--pretty', 'false'], { cwd, env: { ...osEnv(), FORCE_COLOR: '0' }, stdio: ['ignore', out, out], windowsHide: true });
    closeSync(out);
    b.once('exit', (code) => {
      building = false;
      rebuildingCount -= 1;
      if (code === 0) {
        if (stopping) return;
        drop(current);
        current = start(name, process.execPath, args, { cwd, env });
        // 워커도 새 dist로 다시 띄운다
        if (opts.withWorkers) {
          for (const w of workers) drop(w);
          startWorkers();
        }
        savePids(children);
        console.log(`[dev-stack] ${name} 다시 빌드·재시작`);
      } else {
        console.error(`[dev-stack] ${name} 빌드 실패 → ${join(LOGS, `${name}-build.log`)}`);
      }
      if (pending) {
        pending = false;
        rebuild();
      }
    });
  };
  try {
    watchers.push(watchSource(src, rebuild));
  } catch {
    // 이 플랫폼이 재귀 감시를 지원하지 않으면 수동 재시작을 쓴다
  }
  if (opts.withWorkers) startWorkers();
}

function buildServices(envs) {
  const specs = [
    ['identity-svc', 'services/identity-svc', envs.identity, {}],
    ['core-svc', 'services/core-svc', envs.core, { withWorkers: true }],
    ['trust-svc', 'services/trust-svc', envs.trust, {}],
    ['queue-svc', 'services/queue-svc', envs.queue, {}],
    ['admission-ctrl', 'services/admission-ctrl', envs.admission, {}],
    ['purchase-svc', 'services/purchase-svc', envs.purchase, {}],
    ['payment-svc', 'services/payment-svc', envs.payment, {}],
    ['ticket-svc', 'services/ticket-svc', envs.ticket, {}],
    ['ops-svc', 'services/ops-svc', envs.ops, {}],
    ['ops-rt', 'services/ops-rt', envs.opsRt, { plain: true }],
    ['analytics-ingest', 'services/analytics-ingest', envs.analyticsIngest, { plain: true }],
    ['inv-ingest', 'services/inv-ingest', envs.invIngest, { plain: true }],
    ['realtime-gw', 'services/realtime-gw', envs.realtime, {}],
    ['purchase-relay', 'services/purchase-svc', envs.relay, { entry: 'relay', noWatch: true }],
    ['identity-relay', 'services/identity-svc', envs.identityRelay, { entry: 'relay', noWatch: true }],
    ['payment-relay', 'services/payment-svc', envs.paymentRelay, { entry: 'relay', noWatch: true }],
    ['ticket-relay', 'services/ticket-svc', envs.ticketRelay, { entry: 'relay', noWatch: true }],
    ['core-relay', 'services/core-svc', envs.coreRelay, { entry: 'relay', noWatch: true }],
    ['ops-relay', 'services/ops-svc', envs.opsRelay, { entry: 'relay', noWatch: true }],
    ['pg-simulator', 'services/pg-simulator', envs.pgSimulator, { plain: true }],
  ];
  // 엣지 대역(tools/local/local-edge.mjs)이 쓰기 함수의 dist를 읽는다
  if (!has(join(ROOT, 'services/edge-flag-writer/dist/domain/rules.js'))) throw new Error('edge-flag-writer의 dist가 없다. 먼저 `pnpm build`를 한 번 돌려라');
  for (const [name, dir, env, opts] of specs) {
    if (!has(join(ROOT, dir, 'dist', opts.entry === 'relay' ? 'relay.js' : 'main.js'))) {
      throw new Error(`${name}의 dist가 없다. 먼저 \`pnpm build\`(또는 해당 서비스 build)를 한 번 돌려라`);
    }
    startWatch(name, dir, env, opts);
  }
}

function startEdge(envs, withFrontends) {
  start('mock-oidc', process.execPath, [join(ROOT, 'apps/web/scripts/mock-oidc.mjs'), String(P.oidc)], { env: envs.mockOidc });
  start('mock-idv', process.execPath, [join(ROOT, 'services/identity-svc/scripts/mock-idv.mjs'), String(P.mockIdv)], { env: envs.mockIdv });
  start('mock-siteverify', process.execPath, [join(ROOT, 'tools/local/mock-siteverify.mjs'), String(P.mockSiteverify)], { env: { PEAKET_ENV: 'local' } });
  if (envs.solapiSim) start('solapi-sim', process.execPath, [join(ROOT, 'tools/local/local-solapi.mjs'), String(P.solapiSim), join(DEV, 'alimtalk-templates.json')], { env: envs.solapiSim });
  start('local-edge', process.execPath, [join(ROOT, 'tools/local/local-edge.mjs'), String(P.localEdge)], { env: envs.localEdge });
  const local = { env: { PEAKET_ENV: 'local' } };
  start('file-store', process.execPath, [join(ROOT, 'tools/local/local-s3.mjs'), String(P.fileStore), join(DEV, 'files'), SCANNED_BUCKETS.join(',')], local);
  start('webhook-receiver', process.execPath, [join(ROOT, 'tools/local/local-webhook-receiver.mjs'), String(P.webhookReceiver)], local);
  start('errors', process.execPath, [join(ROOT, 'tools/local/local-errors.mjs'), String(P.errors), LOGS, join(DEV, 'seen-errors.json')], local);
  start('gateway-web', process.execPath, [join(ROOT, 'apps/web/scripts/local-fan-gateway.mjs'), String(P.gatewayWeb)], { env: envs.gatewayWeb });
  start('gateway-queue', process.execPath, [join(ROOT, 'apps/web/scripts/local-fan-gateway.mjs'), String(P.gatewayQueue)], { env: envs.gatewayQueue });
  start('partner-gateway', process.execPath, [join(ROOT, 'tools/local/partner-gateway.mjs'), String(P.partnerGateway)], { env: envs.partnerGateway });
  start('scanner-gateway', process.execPath, [join(ROOT, 'tools/local/scanner-gateway.mjs'), String(P.scannerGateway)], { env: envs.scannerGateway });
  start('staff-gateway', process.execPath, [join(ROOT, 'apps/web/scripts/staff-gateway.mjs'), String(P.staffGateway)], { env: envs.gatewayStaff });
  if (!withFrontends) return;
  if (has(BIN.webNext)) start('web-dev', process.execPath, [BIN.webNext, 'dev', '--port', String(P.web)], { cwd: join(ROOT, 'apps/web'), env: envs.web });
  if (has(BIN.partnerNext)) start('partner-dev', process.execPath, [BIN.partnerNext, 'dev', '--port', String(P.partner)], { cwd: join(ROOT, 'apps/partner'), env: envs.partner });
  if (has(BIN.consoleWebpack)) start('console-host-dev', process.execPath, [BIN.consoleWebpack, 'serve', '--mode', 'development'], { cwd: join(ROOT, 'apps/console-host'), env: envs.consoleHost });
  if (has(BIN.scannerVite)) start('scanner-dev', process.execPath, [BIN.scannerVite, '--port', String(P.scanner)], { cwd: join(ROOT, 'apps/scanner'), env: envs.scanner });
  if (has(BIN.queueRoomVite)) start('queue-room-dev', process.execPath, [BIN.queueRoomVite, '--port', String(P.queueRoom)], { cwd: join(ROOT, 'apps/web/queue-room'), env: envs.queueRoom });
}

/** T-30분 점검이 읽는 값 가운데 서비스가 내지 않는 것을 재서 낸다 */
async function startReadiness(envs) {
  // 동결 창 길이는 달력 작업의 계산을 그대로 쓴다. dist가 없으면 그 항목만 '확인할 수 없음'이다
  const freezeCalendar = await import('../../services/freeze-calendar/dist/calendar.js').catch(() => undefined);
  if (!freezeCalendar) console.warn('[dev-stack] freeze-calendar의 dist가 없어 T-30분 점검의 동결 창을 확인하지 못한다. `pnpm build`를 한 번 돌려라');
  const { freezeWindow, ...rest } = readinessMeasures({
    ports: { valkey: P.valkey, kafka: P.kafka },
    urls: {
      web: `http://localhost:${P.web}`,
      core: `http://127.0.0.1:${P.coreHttp}`,
      identity: `http://127.0.0.1:${P.identityHttp}`,
      alertInbox: `http://127.0.0.1:${P.opsAlertInbox}/internal/v1/alertmanager/webhook`,
    },
    tokens: { internal: envs.purchase.PEAKET_INTERNAL_TOKEN, alertInbox: envs.ops.PEAKET_ALERT_WEBHOOK_TOKEN },
    pingPostgres: () => psql('peaket_demo_ops', 'select 1'),
    rebuildingCount: () => rebuildingCount,
    freezeCalendar,
  });
  const faultsFile = faultsFileOf(ROOT);
  startReadinessExporter({ port: P.readinessMetrics, measures: withFaults(freezeCalendar ? { ...rest, freezeWindow } : rest, () => readFaults(faultsFile)) });
}

/** 조사 화면의 시험 자료와 봇 표본의 원장을 채운다. 실패해도 스택은 띄운다(경고만) */
async function seedInvestigationData(exec, password) {
  const d = { exec, url: CLICKHOUSE_URL, password, psql, nowMs: Date.now() };
  try {
    const result = await seedInvestigation(d);
    if (result === 'seeded') console.log('부정 거래 조사의 시험 자료를 넣었다(회차 겨울밤 재즈 클럽). 서버를 켜고 5분쯤 뒤 후보 묶음이 나온다');
    const samples = await syncBotSamples(d);
    if (samples > 0) console.log(`봇 표본 ${samples}건의 원장을 채웠다`);
  } catch (e) {
    console.warn(`[dev-stack] 조사 시험 자료를 넣지 못했다: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 2인 승인과 재인증을 볼 계정을 채운다(dev-accounts.mjs). 실패해도 스택은 띄운다(경고만) */
async function addLocalAccounts(identityEnv) {
  const { DEMO_SECRETS_FILE } = await import('./demo-auth.mjs');
  try {
    const stage = openStage(ROOT);
    applyLocalAccounts({ serverRoot: ROOT, secretsFile: DEMO_SECRETS_FILE, identityEnv, rows: (sql) => stage.rows('identity', sql), write: (sql) => stage.write('identity', sql) });
  } catch (e) {
    console.warn(`[dev-stack] 로컬 시험 계정을 채우지 못했다: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function up(argv) {
  const noFrontends = argv.includes('--no-frontends');
  const solapiSim = argv.includes('--solapi-sim');
  const autoAdmission = argv.includes('--auto-admission');
  const unknown = argv.filter((x) => !['--no-frontends', '--solapi-sim', '--auto-admission'].includes(x));
  if (unknown.length) throw new Error(`up의 모르는 인자: ${unknown.join(', ')}`);
  mkdirSync(DEV, { recursive: true });
  const staleStacks = stopOtherStacks();
  if (staleStacks > 0) {
    console.log(`이전 dev-stack ${staleStacks}개를 정리했다`);
    await sleep(500);
  }
  const olds = readPids();
  if (olds.length) {
    stopTracked();
    await sleep(300);
  }
  writeStackPid();
  process.once('exit', clearStackPid);
  const secretsMod = await loadDemoSecrets();
  ensureSnapshot();
  ensureDirs(secretsMod);

  console.log('Docker 인프라(PostgreSQL·Valkey·Kafka·ClickHouse·Prometheus)를 준비한다');
  startPrometheus();
  ensurePostgresWithPassword(secretsMod.keys.dbPassword);
  const { demoTopics } = await import('./demo-objects.mjs');
  ensureValkey();
  ensureKafka([...demoTopics(), 'ops.command-events', 'support.cases-requested', 'audit.data-accessed', 'audit.data-erased', 'trade.tickets', 'telemetry.purchase', 'telemetry.trust-verdicts', 'investigation.requests']);
  const clickhouse = await ensureClickHouse(secretsMod.keys.clickhousePassword);

  console.log('로컬 PostgreSQL 초기화·마이그레이션');
  const pw = secretsMod.keys.dbPassword;
  pgPassword = pw;
  await ensureDatabaseInit(pw, secretsMod.demoDatabaseInitSql);
  runMigration('identity-svc', pgUrl(demoDbUsers.identity, 'peaket_demo_identity', pw));
  runMigration('core-svc', pgUrl('postgres', 'peaket_demo_core', pw));
  await ensureCoreRoles(pw, secretsMod.demoCoreRolesSql);
  await ensureRelayRoles(pw, 'core');
  runMigration('purchase-svc', pgUrl(demoDbUsers.purchase, 'peaket_demo_purchase', pw));
  runMigration('payment-svc', pgUrl(demoDbUsers.payment, 'peaket_demo_payment', pw));
  runMigration('ticket-svc', pgUrl(demoDbUsers.ticket, 'peaket_demo_ticket', pw));
  runMigration('ops-svc', pgUrl('postgres', 'peaket_demo_ops', pw));
  await ensureOpsRoles(pw, secretsMod.demoOpsRolesSql);
  await ensureRelayRoles(pw, 'ops');
  await restoreDumpsIfEmpty();
  await restoreMissingCoreSeedTables();
  reseedCoreCatalog(pgUrl('postgres', 'peaket_demo_core', pw));
  const { applyDevContent, devContentPlan } = await import('./dev-content.mjs');
  const now = new Date();
  const reset = { restored: restoreValkeySnapshot(), notYetOpen: notYetOpenEventIds(devContentPlan(now).productions, now) };
  const redis = await connectValkey();
  const stale = await resetQueueRuntimeState(redis, reset);
  if (stale > 0) console.log(`${reset.restored ? '스냅샷의' : '오픈 전 시드 회차의'} 옛 대기열 상태 ${stale}개를 지웠다`);
  await clearQueueTotals(clickhouse, reset);
  const valkey = async (args) => {
    const r = await redis.sendCommand(args.map(String));
    return r === null || r === undefined ? '' : typeof r === 'string' ? r : String(r);
  };
  const devContent = await applyDevContent({ root: ROOT, dev: DEV, psql, psqlValue, valkey });
  await syncSeatMapTierPrices();
  await dropSyncedSeatMaps(clickhouse);
  const pgSecrets = loadPgSecrets();
  await syncLocalPaymentPg(pgSecrets);
  const queryCore = (sql) => psql('peaket_demo_core', sql);
  await writeEventDates(EVENT_DATES_FILE, queryCore);
  await seedInvestigationData(clickhouse, secretsMod.keys.clickhousePassword);

  const envs = await buildEnvs(secretsMod, pgSecrets, { solapiSim, autoAdmission });
  mkdirSync(join(DEV, 'env'), { recursive: true });
  for (const [name, env] of Object.entries(envs)) writeFileSync(join(DEV, 'env', `${name}.json`), JSON.stringify(env, null, 2), { mode: 0o600 });
  await addLocalAccounts(envs.identity);
  rmSync(LOGS, { recursive: true, force: true });
  mkdirSync(LOGS, { recursive: true });
  keepEventDates(EVENT_DATES_FILE, queryCore, (message) => console.warn(`[dev-stack] ${message}`));
  console.log('서비스를 호스트에서 watch 모드로 띄운다');
  startBurnExporter({ port: P.burnMetrics, file: burnFileOf(ROOT) });
  startTicketRelay({ port: P.ticketRelay, upstream: `http://127.0.0.1:${P.ticketGrpc}`, refused: () => readRefusedEvents(refusedEventsFileOf(ROOT)) });
  try {
    buildServices(envs);
    startEdge(envs, !noFrontends);

    console.log('준비를 기다린다…');
    const checks = [
      [`http://127.0.0.1:${P.identityHttp}/internal/jwks/fan.json`, 'identity-svc'],
      [`http://127.0.0.1:${P.coreHttp}/v1/home`, 'core-svc'],
      [`http://localhost:${P.gatewayWeb}/v1/home`, 'gateway-web'],
      [`http://localhost:${P.gatewayQueue}/v1/home`, 'gateway-queue'],
      [`http://127.0.0.1:${P.oidc}/kakao/.well-known/openid-configuration`, 'mock-oidc'],
      [`http://localhost:${P.partnerGateway}/healthz`, 'partner-gateway'],
      [`http://localhost:${P.scannerGateway}/healthz`, 'scanner-gateway'],
      [`http://127.0.0.1:${P.opsHttp}/v1/ops/auth/sessions/me`, 'ops-svc'],
    ];
    for (const [url, name] of checks) {
      try {
        await waitHttp(url, 120_000, name);
      } catch (e) {
        for (const c of children) console.error(`--- ${c.name} 로그 ---\n${tail(c.log, 20)}`);
        throw e;
      }
    }
    for (const port of [P.queueMgmt, P.admissionMgmt, P.purchaseHttp, P.purchaseMgmt, P.paymentMgmt, P.ticketMgmt, P.opsMgmt, P.opsRtMgmt, P.trustMgmt, P.trustGrpc, P.realtimeMgmt, P.queueControl, P.admissionControl, P.purchaseControl, P.paymentControl, P.pgSim, P.imageGrpc, P.imageHttp, P.localEdge, P.invIngestMgmt, P.fileStore, P.webhookReceiver, P.errors, ...(solapiSim ? [P.solapiSim] : [])]) await waitPort(port, 120_000, `포트 ${port}`);
    await registerLocalPayoutHolder(envs.pgSimulator.PG_SIMULATOR_SECRET_KEY);
    await registerLocalPayoutPartner({ simulatorKey: envs.pgSimulator.PG_SIMULATOR_SECRET_KEY, contractId: envs.payment.PEAKET_PAYOUT_PORTONE_CONTRACT_ID });
    await restoreLocalTossSellers(envs.pgSimulator.PG_SIMULATOR_SECRET_KEY);
    // 새로 시드한 회차는 판매 열기를 불러 좌석 비트맵·세대 키를 만든다(없으면 스냅샷이 503이다).
    const purchaseToken = envs.purchase.PEAKET_INTERNAL_TOKEN;
    for (const o of devContent.saleOpens) {
      try {
        const open = () =>
          fetch(`http://127.0.0.1:${P.purchaseHttp}/internal/v1/events/${o.eventId}/sale-open`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...(purchaseToken ? { 'x-peaket-internal-token': purchaseToken } : {}) },
            body: JSON.stringify({ openAtMs: o.openAtMs, startsAtMs: o.startsAtMs }),
          });
        let res = await open();
        // purchase-svc가 core-svc보다 먼저 뜨면 잠깐 503이다. 같은 요청을 다시 보내도 한 번만 연다
        for (let tries = 0; res.status === 503 && tries < 10; tries += 1) {
          await sleep(1_000);
          res = await open();
        }
        if (!res.ok) console.warn(`[dev-stack] ${o.eventId} 판매 열기 응답 ${res.status}`);
      } catch (e) {
        console.warn(`[dev-stack] ${o.eventId} 판매 열기 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!noFrontends) {
      if (has(BIN.webNext)) await waitHttp(`http://localhost:${P.web}/preview`, 180_000, 'web-dev');
      if (has(BIN.partnerNext)) await waitHttp(`http://localhost:${P.partner}/login`, 180_000, 'partner-dev');
      if (has(BIN.consoleWebpack)) await waitHttp(`http://localhost:${P.consoleHost}/login`, 180_000, 'console-host-dev');
      if (has(BIN.scannerVite)) await waitHttp(`http://localhost:${P.scanner}/login`, 120_000, 'scanner-dev');
      if (has(BIN.queueRoomVite)) await waitHttp(`http://localhost:${P.queueRoom}/preview`, 120_000, 'queue-room-dev');
    }
  } catch (e) {
    stopAll();
    throw e;
  }
  savePids(children);
  await startReadiness(envs);
  startWarehouse(clickhouse, secretsMod.keys.clickhousePassword);
  console.log(`\n호스트 dev 스택 준비 완료 (로그: ${LOGS})`);
  console.log(`  웹          http://localhost:${P.web}/preview`);
  console.log(`  파트너      http://localhost:${P.partner}/login`);
  console.log(`  관제        http://localhost:${P.consoleHost}/login`);
  console.log(`  스캐너      http://localhost:${P.scanner}/login`);
  console.log(`  대기실      http://localhost:${P.queueRoom}/preview`);
  console.log(`  게이트웨이  http://localhost:${P.gatewayWeb} · http://localhost:${P.gatewayQueue} · 파트너 http://localhost:${P.partnerGateway} · 스캐너 http://localhost:${P.scannerGateway}`);
  console.log(`  지표        ${PROMETHEUS_URL}`);
  console.log(`  웹훅 수신   http://localhost:${P.webhookReceiver} (파트너에 등록할 주소: https://webhook.receiver.example/orders)`);
  console.log(`  백엔드      identity :${P.identityHttp}  core :${P.coreHttp}  queue :${P.queueHttp}  purchase :${P.purchaseHttp}  payment :${P.paymentHttp}  ticket :${P.ticketHttp}  ops :${P.opsHttp}  trust :${P.trustHttp}  realtime :${P.realtimeHttp}  pg-sim :${P.pgSim}`);
  console.log('서비스 코드를 고치면 감지해서 그 서비스만 다시 빌드·재시작한다. 끄려면 Ctrl+C 또는 `down`.');
  setInterval(() => {}, 1 << 30);
  process.once('SIGINT', () => {
    stopAll();
    clearStackPid();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    stopAll();
    clearStackPid();
    process.exit(0);
  });
}

/** 컨테이너와 자료를 모두 지운다. 이름 붙은 볼륨은 `rm -v`로 지워지지 않아 따로 지운다(남으면 새 DB와 어긋난 옛 판매가 보인다) */
function removeContainers() {
  for (const c of Object.values(C)) dockerQuiet(['rm', '-f', '-v', c]);
  dockerQuiet(['volume', 'rm', '-f', CLICKHOUSE_VOLUME, PROMETHEUS_VOLUME]);
}

function down(argv) {
  const all = argv.includes('--all');
  const stacks = stopOtherStacks();
  const n = stopTracked();
  rmSync(STACK_FILE, { force: true });
  if (all) {
    removeContainers();
  }
  console.log(`${all ? `프로세스 ${n}개와 컨테이너를 멈췄다` : `프로세스 ${n}개를 멈췄다(컨테이너는 유지)`}${stacks > 0 ? ` (dev-stack ${stacks}개 포함)` : ''}`);
}

function reset() {
  stopOtherStacks();
  stopTracked();
  rmSync(STACK_FILE, { force: true });
  removeContainers();
  console.log('컨테이너를 지웠다. 다음 up이 스냅샷에서 다시 복원한다');
}

function status() {
  const pids = readPids();
  for (const e of pids) {
    let alive = true;
    try {
      process.kill(e.pid, 0);
    } catch {
      alive = false;
    }
    console.log(`${alive ? '○' : '×'} ${e.name} pid=${e.pid} ${e.log}`);
  }
  for (const [k, c] of Object.entries(C)) console.log(`${k}: ${containerState(c)}`);
}

const [cmd = 'status', ...args] = process.argv.slice(2);
try {
  if (cmd === 'up') await up(args);
  else if (cmd === 'down') down(args);
  else if (cmd === 'reset') reset();
  else if (cmd === 'snapshot') snapshotFromKind();
  else if (cmd === 'status') status();
  else usage();
} catch (e) {
  console.error(`dev-stack: ${e?.message ?? e}`);
  process.exit(1);
}
