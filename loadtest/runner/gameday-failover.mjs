// OPS-490 복원 연습 R-PG-FAILOVER: PostgreSQL 주 서버를 강제로 끝내고 복제본을 승격해, 앱 쪽 재시도·멱등·Outbox가 이어지는지 본다.
//
// 정본: docs/verification.md §5.3 'Aurora 다중 AZ 장애 조치', docs/runbooks/RB-10.md, ADR-0116(Outbox 릴레이).
// 앱 쪽은 흉내가 아니라 합본 이미지 안의 제품 코드다: 플랫폼 DB 연결 풀, Outbox 쓰기, Outbox 릴레이, purchase-svc 마이그레이션.
// Kafka 자리만 받은 순서를 적는 대역이고, 업무 행은 멱등키가 유일한 작은 표 하나다.
// 복제는 동기다. 운영 저장소는 주 서버가 죽어도 확인한 쓰기를 잃지 않으므로 같은 조건을 만든다. 승격에 걸리는 시간은 관리형 서비스의 것이 아니다.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { containerStage, dockerRunner, errorText, failureText, until, verdictOf } from './gameday-containers.mjs';

export const FAILOVER = Object.freeze({
  prefix: 'peaket-gd-pgfo-',
  label: 'peaket.gameday.pgfailover',
  postgres: 'postgres:18-alpine',
  app: 'peaket/bundle:local',
  dataDir: '/var/lib/postgresql/18/docker',
  database: 'app',
  /** 주 서버를 죽이기 전·승격한 뒤 쓰기를 이어 가는 시간 */
  beforeMs: 5_000,
  afterMs: 8_000,
});
/** 이 작업 폴더에서 빌드한 플랫폼 코드. 있으면 이미지 안의 옛 코드 대신 쓴다 */
const PLATFORM_DIST = fileURLToPath(new URL('../../packages/platform/dist', import.meta.url));
export const failoverStage = (runId, docker = dockerRunner()) => containerStage(FAILOVER, runId, docker);

/** 앱 컨테이너에서 도는 글. 쓰기 넷이 같은 멱등키로 될 때까지 다시 시도하고, 릴레이가 Outbox를 보낸다. SIGTERM을 받으면 결과를 한 줄로 낸다 */
export const WRITER = `
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
const entry = realpathSync('/app/node_modules/@peaket/platform/dist/index.js');
const { createDatabase, writeOutbox, OutboxRelay, OutboxRelayMetrics, PlatformMetrics, systemClock } = await import(entry);
const { sql } = await import(createRequire(entry).resolve('drizzle-orm'));
const database = createDatabase({ url: process.env.DB_URL, applicationName: 'gameday', max: 8 });
await database.pool.query('create table if not exists gd_order (idem_key text primary key, writer int not null, n int not null)');
const acked = [], sent = [], errors = [];
let stopping = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const writer = async (w) => {
  for (let n = 0; !stopping; n++) {
    const key = w + '-' + n;
    for (let tries = 1; ; tries++) {
      try {
        const fresh = await database.transaction(async (tx) => {
          const r = await tx.execute(sql\`insert into gd_order values (\${key}, \${w}, \${n}) on conflict do nothing returning 1\`);
          if (r.rows.length === 1) await writeOutbox(tx, systemClock, [{ topic: 'gameday', key: String(w), payload: Buffer.from(key) }]);
          return r.rows.length === 1;
        }, { statementTimeoutMs: 1000 });
        acked.push({ key, at: Date.now(), tries, replayed: !fresh });
        break;
      } catch (e) {
        errors.push(Date.now());
        if (stopping) return;
        await wait(100);
      }
    }
    await wait(40);
  }
};
const stop = new AbortController();
const relay = new OutboxRelay({ database, clock: systemClock, leader: { isLeader: () => true }, metrics: new OutboxRelayMetrics(new PlatformMetrics('gameday').registry, 'gameday'),
  publisher: { publish: async (rows) => { for (const r of rows) sent.push({ id: r.id, key: r.key, value: r.payload.toString() }); } } });
const relaying = relay.runLoop(stop.signal);
process.once('SIGTERM', async () => {
  stopping = true;
  await writers;
  for (let i = 0; i < 100; i++) { const r = await database.pool.query('select count(*)::int as n from outbox where sent_at is null').catch(() => null); if (r?.rows[0].n === 0) break; await wait(100); }
  stop.abort();
  await relaying;
  process.stdout.write('@@RESULT ' + JSON.stringify({ acked, sent, errors }) + '\\n', () => process.exit(0));
});
const writers = Promise.all([0, 1, 2, 3].map(writer));
console.log('@@READY');
`;

/** 앱이 적은 것과 새 주 서버의 표를 견준다 */
export function compareLedgers({ acked, sent, rows }) {
  const inDb = new Set(rows);
  const delivered = new Set(sent.map((s) => s.value));
  let disorder = 0;
  const lastOf = new Map();
  const seen = new Set();
  for (const s of sent) {
    if (seen.has(s.id)) continue; // 다시 보낸 것은 받는 쪽이 사건 ID로 거른다
    seen.add(s.id);
    const n = Number(s.value.split('-')[1]);
    if (n < (lastOf.get(s.key) ?? -1)) disorder += 1;
    lastOf.set(s.key, n);
  }
  return {
    acked: acked.length,
    lost: acked.filter((a) => !inDb.has(a.key)).length,
    duplicateRows: rows.length - inDb.size,
    undelivered: rows.filter((k) => !delivered.has(k)).length,
    phantom: [...delivered].filter((k) => !inDb.has(k)).length,
    /** 같은 사건을 한 번 더 보낸 수. 한 번 이상 보내기라 정상이다 */
    redelivered: sent.length - seen.size,
    /** 응답을 잃었지만 이미 쓰인 것을 멱등키로 알아본 수 */
    replayed: acked.filter((a) => a.replayed).length,
    eventsPerOrder: seen.size === inDb.size,
    disorder,
  };
}

/** 확인된 쓰기가 가장 오래 끊긴 구간. 앱의 시계만 쓰므로 명령이 걸린 시간이나 두 시계의 차이가 섞이지 않는다 */
export function outageOf({ acked, errors }) {
  const at = acked.map((a) => a.at).sort((a, b) => a - b);
  let gap = { ms: 0, from: null, to: null };
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > gap.ms) gap = { ms: at[i] - at[i - 1], from: at[i - 1], to: at[i] };
  return {
    outageSec: Math.round(gap.ms / 10) / 100,
    ackedBefore: at.filter((t) => t <= gap.from).length,
    ackedAfter: at.filter((t) => t >= gap.to).length,
    errorsDuring: errors.filter((t) => t >= gap.from && t <= gap.to).length,
  };
}

const count = (v) => Number.isInteger(v) && v >= 0;

export function judgeFailover(e = {}) {
  const unknown = [];
  const failed = [];
  const need = (ok, why) => { if (!ok) unknown.push(why); return ok; };
  need(e.synchronous === true, '죽이기 전 동기 복제가 서 있었음을 확인하지 못했다');
  need(e.primaryDead === true, '옛 주 서버가 죽었음을 확인하지 못했다');
  need(e.promoted === true, '복제본이 주 서버가 됐음을 확인하지 못했다');
  need(count(e.ackedBefore) && e.ackedBefore > 0, '장애 전에 확인된 쓰기가 없다');
  need(count(e.errorsDuring) && e.errorsDuring > 0, '앱이 장애를 겪지 않았다(끊긴 동안 실패한 쓰기가 없다)');
  const l = e.ledger;
  if (need(l && ['acked', 'lost', 'duplicateRows', 'undelivered', 'phantom', 'disorder'].every((k) => count(l[k])), '앱의 기록과 표를 견주지 못했다')) {
    for (const [key, what] of [['lost', '확인했는데 사라진 쓰기'], ['duplicateRows', '두 번 쓰인 행'], ['undelivered', 'Outbox가 보내지 못한 행'], ['phantom', '표에 없는데 보낸 사건'], ['disorder', '순서가 뒤집힌 사건']]) {
      if (l[key] > 0) failed.push(`${what} ${l[key]}건`);
    }
    if (l.eventsPerOrder !== true) failed.push('행 하나에 사건 하나가 아니다');
  }
  if (need(count(e.ackedAfter), '승격 뒤 쓰기 수를 읽지 못했다') && e.ackedAfter === 0) failed.push('승격한 뒤 앱이 다시 쓰지 못했다');
  if (need(typeof e.cleaned === 'boolean', '정리 결과를 확인하지 못했다') && !e.cleaned) failed.push('이 실행의 컨테이너나 볼륨이 남았다');
  if (e.error) unknown.unshift(`도중에 멈췄다: ${e.error}`);
  return { ...verdictOf({ unknown, failed }), outageSec: Number.isFinite(e.outageSec) ? e.outageSec : null };
}

export async function runFailover({ runId, docker = dockerRunner(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, platformDist = existsSync(PLATFORM_DIST) ? PLATFORM_DIST : null, log = () => {} }) {
  const stage = failoverStage(runId, docker);
  const wait = (what, ms, probe) => until(what, ms, probe, { now, sleep });
  const evidence = { platformCode: platformDist ? '이 작업 폴더의 빌드' : '이미지 안의 빌드' };
  const primary = stage.nameOf('primary');
  const standby = stage.nameOf('standby');
  const app = stage.nameOf('app');
  const password = randomBytes(18).toString('base64url');
  const psql = (container, text, db = FAILOVER.database) => docker(['exec', container, 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qtAX', '-c', text]).trim();
  const ready = (container) => docker(['exec', container, 'cat', '/proc/1/comm']).trim() === 'postgres' && psql(container, 'select 1', 'postgres') === '1';
  let started = false;
  try {
    const existing = Object.values(stage.listed()).flat();
    if (existing.length) throw new Error(`같은 실행 ID의 자원이 이미 있다: ${existing.join(', ')}`);
    for (const image of [FAILOVER.postgres, FAILOVER.app]) docker(['image', 'inspect', image, '--format', '{{.Id}}']);
    started = true;

    log('주 서버와 동기 복제본을 띄운다');
    const network = stage.network();
    stage.run({ part: 'primary', image: FAILOVER.postgres, network, alias: 'db', env: [`POSTGRES_PASSWORD=${password}`, `POSTGRES_DB=${FAILOVER.database}`], volumes: [[stage.volume('primary-data'), '/var/lib/postgresql']], command: ['postgres', '-c', 'wal_level=replica', '-c', 'max_connections=50'] });
    await wait('주 서버 준비', 60_000, () => ready(primary));
    docker(['exec', primary, 'sh', '-c', `echo 'host replication postgres all scram-sha-256' >> ${FAILOVER.dataDir}/pg_hba.conf`]);
    psql(primary, 'select pg_reload_conf()', 'postgres');
    const url = `postgres://postgres:${password}@db:5432/${FAILOVER.database}`;
    stage.run({
      part: 'migrate', image: FAILOVER.app, network, detach: false, env: ['PEAKET_ENV=local', `PEAKET_MIGRATION_DATABASE_URL=${url}`],
      command: ['sh', '-c', 'cd "$(readlink -f node_modules/@peaket/purchase-svc)" && exec node scripts/migrate.mjs'],
    });
    stage.run({
      part: 'standby', image: FAILOVER.postgres, network, user: 'postgres', env: [`PGPASSWORD=${password}`], volumes: [[stage.volume('standby-data'), '/var/lib/postgresql']],
      command: ['sh', '-ec', `pg_basebackup -h db -U postgres -D ${FAILOVER.dataDir} -X stream -R -d 'application_name=standby' && chmod 700 ${FAILOVER.dataDir} && exec postgres`],
    });
    await wait('복제본 연결', 60_000, () => psql(primary, "select count(*) from pg_stat_replication where state = 'streaming'", 'postgres') === '1');
    psql(primary, "alter system set synchronous_standby_names = '*'", 'postgres');
    psql(primary, 'select pg_reload_conf()', 'postgres');
    await wait('동기 복제', 20_000, () => psql(primary, "select count(*) from pg_stat_replication where sync_state = 'sync'", 'postgres') === '1');

    log('제품 코드로 쓰기와 Outbox 릴레이를 켠다');
    const platformAt = platformDist && docker(['run', '--rm', '--pull', 'never', '--network', 'none', FAILOVER.app, 'readlink', '-f', 'node_modules/@peaket/platform']).trim();
    stage.run({ files: platformDist ? [[`${platformDist}/.`, `${platformAt}/dist`]] : [], part: 'app', image: FAILOVER.app, network, env: [`DB_URL=${url}`], command: ['sh', '-c', 'exec node --input-type=module -e "$1" 2>&1', 'sh', WRITER] });
    await wait('앱 준비', 30_000, () => docker(['logs', app]).includes('@@READY'));
    await sleep(FAILOVER.beforeMs);
    evidence.synchronous = psql(primary, "select count(*) from pg_stat_replication where sync_state = 'sync'", 'postgres') === '1';

    log('주 서버를 강제로 끝낸다');
    docker(['kill', '-s', 'KILL', primary]);
    evidence.primaryDead = docker(['inspect', primary, '--format', '{{.State.Running}}']).trim() === 'false';

    log('복제본을 승격하고 주소를 옮긴다');
    psql(standby, 'select pg_promote(true, 30)', 'postgres');
    // 새 주 서버는 복제본이 없으므로 동기 확인을 기다리지 않게 한다(복제한 설정에 남아 있으면 쓰기가 멈춘다)
    psql(standby, "alter system reset synchronous_standby_names", 'postgres');
    psql(standby, 'select pg_reload_conf()', 'postgres');
    docker(['network', 'disconnect', '-f', network, primary]);
    docker(['network', 'disconnect', network, standby]);
    docker(['network', 'connect', '--alias', 'db', network, standby]);
    evidence.promoted = psql(standby, 'select pg_is_in_recovery()', 'postgres') === 'f';
    await sleep(FAILOVER.afterMs);

    log('앱을 멈추고 기록을 견준다');
    docker(['kill', '-s', 'TERM', app]);
    await wait('앱 끝남', 30_000, () => docker(['inspect', app, '--format', '{{.State.Running}}']).trim() === 'false');
    const line = docker(['logs', app]).split('\n').find((l) => l.startsWith('@@RESULT '));
    if (!line) throw new Error('앱이 결과를 내지 않았다');
    const result = JSON.parse(line.slice('@@RESULT '.length));
    const rows = psql(standby, 'select idem_key from gd_order').split('\n').filter(Boolean);
    Object.assign(evidence, outageOf(result));
    evidence.ledger = compareLedgers({ ...result, rows });
  } catch (e) {
    evidence.error = failureText(e);
    // 정리하면 사라지므로 앱이 마지막에 남긴 글을 먼저 읽어 둔다(합성 자료만 있고 비밀번호는 주소에만 있다)
    try {
      evidence.appLog = docker(['logs', '--tail', '15', app]).replaceAll(password, '***').slice(-3_000);
    } catch {
      // 앱을 띄우기 전에 멈췄다
    }
  } finally {
    if (started) {
      log('정리');
      try {
        const done = stage.cleanup();
        evidence.cleaned = done.cleaned;
        if (!done.cleaned) evidence.left = done.left;
      } catch (e) {
        evidence.cleaned = false;
        evidence.cleanupError = errorText(e);
      }
    }
  }
  return { runId, ...judgeFailover(evidence), evidence };
}
