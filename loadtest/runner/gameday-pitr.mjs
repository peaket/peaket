// OPS-490 복원 연습 R-PITR: PostgreSQL 컨테이너만으로 도는 가장 작은 시점 복원 무대(기본 백업 + WAL 다시 돌리기).
//
// 정본: docs/verification.md §5.3 'PITR 복원 연습'·V-T32, docs/runbooks/RB-10.md,
//       docs/security/data-classification.md '백업 보존 상한과 파기'(복원하면 파기를 다시 적용한다).
// 계획: docs/review/plans/GAMEDAY-prep-2026-12-24.md.
//
// 차례: 주 서버와 WAL 보관 → 기본 백업 → 백업 뒤 거래 → 복원 시점 기록 → 파기와 잘못된 대량 삭제 → 주 서버 정지
//       → 새 볼륨에 시점 복원 → 복원 시점의 내용과 대조 → 파기 다시 적용 → 읽기·쓰기 확인 → 정리.
// 계정은 identity-svc의 실제 마이그레이션으로 만든 표에 넣고, 다시 적용은 제품의 작업(ops-svc dist/jobs/erasure-reapply.js, ADR-0555)이 한다.
// 기록은 복원하는 DB와 다른 볼륨에 사본 꼴로 둔다. ops DB까지 잃은 경우와 같다. 작업은 합본 이미지에 이 폴더에서 빌드한 dist를 넣어 돌린다.
// 무대는 이 실행이 새로 만든 컨테이너·볼륨·안쪽 네트워크뿐이고 바깥과 이어지지 않는다(gameday-containers.mjs).
import { randomBytes, randomUUID } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { containerStage, dockerRunner, errorText, failureText, until, verdictOf } from './gameday-containers.mjs';

export const PITR = Object.freeze({
  image: 'postgres:18-alpine',
  app: 'peaket/bundle:local',
  prefix: 'peaket-gd-pitr-',
  label: 'peaket.gameday.pitr',
  dataDir: '/var/lib/postgresql/18/docker',
  /** 백업 전·백업 뒤 거래 수와 파기할 계정 수. 작은 값이면 된다(시간이 아니라 맞음을 본다) */
  ordersBeforeBackup: 2_000,
  ordersAfterBackup: 500,
  accounts: 50,
  purgedAccounts: 3,
  readyTimeoutMs: 60_000,
  restoreTimeoutMs: 120_000,
});

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** 이 작업 폴더에서 빌드한 제품 코드. 합본 이미지의 옛 코드 대신 쓴다 */
export const JOB_DIST = Object.freeze({ platform: `${ROOT}packages/platform/dist`, contracts: `${ROOT}packages/contracts/dist`, ops: `${ROOT}services/ops-svc/dist` });
/** identity-svc의 실제 마이그레이션(번호 차례) */
const identitySchema = () => globSync('services/identity-svc/migrations/*.sql', { cwd: ROOT }).sort().map((f) => readFileSync(`${ROOT}${f}`, 'utf8')).join('\n;\n');

/** 주 서버에서 계정을 파기하고 기록의 사본을 남긴다. 서비스의 파기 코드와 같은 결과인지는 ops-svc 통합 시험이 본다 */
export const ERASER = `
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
const { createDatabase, erasureRecords, reapplyErasure, systemClock } = await import(realpathSync('/app/node_modules/@peaket/platform/dist/index.js'));
const database = createDatabase({ url: process.env.DB_URL, applicationName: 'gameday-erase', max: 1 });
for (const id of process.env.IDS.split(',')) {
  for (const record of erasureRecords(systemClock, { service: 'identity-svc', target: 'account', basis: 'WITHDRAWAL', refs: [id], erasedAt: Date.now() })) {
    await reapplyErasure(database, record);
    const dir = '/copies/erasures/v1/' + record.erasedAt.slice(0, 10);
    mkdirSync(dir, { recursive: true });
    writeFileSync(dir + '/' + record.eventKey + '.json', JSON.stringify(record));
  }
}
await database.close();`;

/** 작업의 정규 로그에서 결과 줄 하나를 읽는다 */
export function jobResult(text) {
  for (const line of String(text ?? '').split('\n').reverse()) {
    try {
      const v = JSON.parse(line);
      if (v.job === 'erasure-reapply') return v;
    } catch { /* 로그가 아닌 줄 */ }
  }
  return {};
}

export const pitrStage = (runId, docker = dockerRunner()) => containerStage(PITR, runId, docker);

/** 시점 복원 설정(postgresql.auto.conf에 더한다). 시각은 DB가 준 값만 받는다 */
export function recoveryConf(targetTime) {
  if (typeof targetTime !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(targetTime)) throw new Error(`복원 시점이 틀렸다: ${targetTime}`);
  return [
    "restore_command = 'cp /archive/%f %p'",
    `recovery_target_time = '${targetTime.replace('T', ' ').replace('Z', '+00')}'`,
    'recovery_target_inclusive = on',
    "recovery_target_action = 'promote'",
    // 복원한 서버가 같은 보관 폴더에 쓰지 않게 끈다
    'archive_mode = off',
    '',
  ].join('\n');
}

const count = (v) => Number.isInteger(v) && v >= 0;

/**
 * 연습 증거를 판정한다. 확인하지 못한 것이 하나라도 있으면 '판정 못 함'이고, 확인했는데 틀리면 '미달'이다.
 * - 손상과 파기가 실제로 났는지(주입 확인)를 먼저 본다. 안 났으면 복원이 맞아도 뜻이 없다.
 */
export function judgePitr(e = {}) {
  const unknown = [];
  const failed = [];
  const need = (ok, why) => { if (!ok) unknown.push(why); return ok; };
  const check = (ok, why) => { if (!ok) failed.push(why); };

  need(e.damage?.applied === true, '잘못된 삭제가 실제로 일어났음을 확인하지 못했다');
  need(count(e.damage?.ordersAfter) && e.damage.ordersAfter === 0, '삭제 뒤 남은 주문 수를 확인하지 못했다');
  need(e.primaryStopped === true, '손상된 주 서버가 멈췄음을 확인하지 못했다');
  need(e.archivedThroughDamage === true, '손상 시점까지의 WAL이 보관됐음을 확인하지 못했다(시점 복원이 아니라 WAL 끝까지의 복원일 수 있다)');
  const target = e.expected;
  if (need(target && count(target.orders) && target.orders > 0 && typeof target.digest === 'string' && target.digest !== '', '복원 시점의 기준값(주문 수·지문)이 없다')) {
    if (need(e.restored && count(e.restored.orders) && typeof e.restored.digest === 'string', '복원 뒤 주문 수·지문을 읽지 못했다')) {
      check(e.restored.orders === target.orders, `복원한 주문 ${e.restored.orders}건이 기준 ${target.orders}건과 다르다`);
      check(e.restored.digest === target.digest, '복원한 주문의 지문이 기준과 다르다');
    }
    need(target.orders > (e.ordersAtBackup ?? Infinity), '백업 뒤 거래가 없어 WAL을 다시 돌렸는지 가를 수 없다');
  }
  need(e.recovery?.inRecovery === false, '복원한 서버가 복구를 마치고 쓰기를 받는지 확인하지 못했다');
  if (need(count(e.purge?.logged) && e.purge.logged > 0, '복원 시점 뒤의 파기 기록이 없다')) {
    if (need(count(e.purge.visibleBeforeReapply), '다시 적용하기 전의 개인정보 수를 읽지 못했다')) {
      need(e.purge.visibleBeforeReapply === e.purge.logged, '복원 직후 파기했던 개인정보가 다시 보이지 않았다(복원 시점이 파기 앞이 아니다)');
    }
    if (need(count(e.purge.reapplied) && count(e.purge.visibleAfterReapply), '파기를 다시 적용한 결과를 읽지 못했다')) {
      check(e.purge.reapplied === e.purge.logged, `다시 적용한 파기 ${e.purge.reapplied}건이 기록 ${e.purge.logged}건과 다르다`);
      check(e.purge.remaining === 0, `작업이 센 남은 행이 0이 아니다: ${e.purge.remaining}`);
      check(e.purge.visibleAfterReapply === 0, `다시 적용한 뒤에도 개인정보 ${e.purge.visibleAfterReapply}건이 남았다`);
    }
    if (need(count(e.purge.ordersAfterReapply), '파기 뒤 거래 기록 수를 읽지 못했다')) {
      check(e.purge.ordersAfterReapply === target?.orders, '파기를 다시 적용하면서 거래 기록이 바뀌었다');
    }
  }
  if (need(typeof e.writable === 'boolean', '복원한 서버의 쓰기 시험을 하지 않았다')) check(e.writable, '복원한 서버에 쓰지 못했다');
  if (need(typeof e.cleaned === 'boolean', '정리 결과를 확인하지 못했다')) check(e.cleaned, '이 실행의 컨테이너나 볼륨이 남았다');

  return { ...verdictOf({ unknown, failed }), restoreSec: Number.isFinite(e.recovery?.seconds) ? e.recovery.seconds : null };
}

const ACCOUNT_ID = "('00000000-0000-7000-8000-' || lpad(%::text, 12, '0'))::uuid";
const accountId = (n) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const SEED_SQL = `
create table orders (id int primary key, account_id int not null, amount int not null);
insert into account (id, status, email, nickname, created_at) select ${ACCOUNT_ID.replace('%', 'g')}, 'ACTIVE', 'synthetic-' || g || '@example.com', 'n' || g, now() from generate_series(1, ${PITR.accounts}) g;
insert into orders select g, 1 + g % ${PITR.accounts}, 1000 + g from generate_series(1, ${PITR.ordersBeforeBackup}) g;
checkpoint;`;
const DIGEST_SQL = "select count(*) || '|' || coalesce(md5(string_agg(id || ':' || account_id || ':' || amount, ',' order by id)), '') from orders";

/**
 * 연습을 끝까지 돌린다. 던지지 않는다: 도중에 실패하면 거기까지의 증거와 오류로 판정하고, 늘 정리한다.
 * @returns {Promise<{ runId: string, verdict: string, reasons: string[], restoreSec: number|null, evidence: object, timeline: {step: string, at: string}[] }>}
 */
export async function runPitr({ runId, dist = JOB_DIST, docker = dockerRunner(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = () => {} }) {
  const stage = pitrStage(runId, docker);
  const primary = stage.nameOf('primary');
  const restored = stage.nameOf('restored');
  const evidence = {};
  const timeline = [];
  const step = (name) => { timeline.push({ step: name, at: new Date(now()).toISOString() }); log(name); };
  const psql = (container, sql) => docker(['exec', '-i', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtAX'], { input: sql }).trim();
  const number = (container, sql) => {
    const text = psql(container, sql);
    if (!/^\d+$/.test(text)) throw new Error(`수를 읽지 못했다: ${text.slice(0, 80)}`);
    return Number(text);
  };
  const digest = (container) => {
    const [orders, hash] = psql(container, DIGEST_SQL).split('|');
    return { orders: Number(orders), digest: hash };
  };
  const wait = (what, ms, probe) => until(what, ms, probe, { now, sleep });
  // 처음 뜰 때 이미지가 초기화용 임시 서버를 잠깐 띄운다. 그것을 준비로 잘못 보지 않게 1번 프로세스가 postgres인지도 본다
  const ready = (container) => {
    const pid1 = docker(['exec', container, 'cat', '/proc/1/comm']).trim();
    if (pid1 !== 'postgres') return false;
    return psql(container, 'select 1') === '1';
  };

  let started = false;
  try {
    const existing = Object.values(stage.listed()).flat();
    if (existing.length) throw new Error(`같은 실행 ID의 자원이 이미 있다: ${existing.join(', ')}`);
    for (const image of [PITR.image, PITR.app]) docker(['image', 'inspect', image, '--format', '{{.Id}}']);

    step('무대 만들기');
    started = true;
    const network = stage.network();
    const password = randomBytes(18).toString('base64url');
    const [data, archive, backup, restore, copies] = ['data', 'archive', 'backup', 'restore', 'copies'].map((v) => stage.volume(v));
    stage.run({ part: 'init', image: PITR.image, detach: false, user: 'root', volumes: [[archive, '/archive'], [backup, '/backup'], [copies, '/copies']], command: ['sh', '-ec', 'chown postgres:postgres /archive /backup && chown 1000:1000 /copies'] });
    stage.run({
      part: 'primary', image: PITR.image, network, alias: 'primary', env: [`POSTGRES_PASSWORD=${password}`],
      volumes: [[data, '/var/lib/postgresql'], [archive, '/archive'], [backup, '/backup']],
      command: ['postgres', '-c', 'wal_level=replica', '-c', 'archive_mode=on', '-c', 'archive_command=test ! -f /archive/%f && cp %p /archive/%f'],
    });
    await wait('주 서버 준비', PITR.readyTimeoutMs, () => ready(primary));
    psql(primary, identitySchema());
    psql(primary, SEED_SQL);
    evidence.ordersAtBackup = number(primary, 'select count(*) from orders');

    step('기본 백업');
    docker(['exec', '--user', 'postgres', primary, 'pg_basebackup', '-U', 'postgres', '-D', '/backup/base', '-X', 'none', '-c', 'fast', '--no-password']);

    step('백업 뒤 거래');
    psql(primary, `insert into orders select g, 1 + g % ${PITR.accounts}, 1000 + g from generate_series(${PITR.ordersBeforeBackup + 1}, ${PITR.ordersBeforeBackup + PITR.ordersAfterBackup}) g;`);
    evidence.expected = digest(primary);
    const target = psql(primary, `select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
    evidence.targetTime = target;
    step('복원 시점 기록');
    await sleep(1_100);

    step('파기와 잘못된 대량 삭제');
    const packageOf = (name) => docker(['run', '--rm', '--pull', 'never', '--network', 'none', PITR.app, 'readlink', '-f', `node_modules/@peaket/${name}`]).trim();
    // 작업의 의존(drizzle-orm·@aws-sdk)은 플랫폼 패키지 옆에 있다. 그 안에 두면 이미지에 없는 ops-svc 패키지 없이도 찾는다
    const platformAt = packageOf('platform');
    const opsAt = `${platformAt}/gameday-ops`;
    stage.run({
      part: 'job', image: PITR.app, network, volumes: [[copies, '/copies']], command: ['sleep', '3600'],
      files: [[`${dist.platform}/.`, `${platformAt}/dist`], [`${dist.contracts}/.`, `${packageOf('contracts')}/dist`], [dist.ops, opsAt]],
    });
    const exec = (env, command) => docker(['exec', ...env.flatMap((e) => ['-e', e]), stage.nameOf('job'), ...command]);
    const purged = Array.from({ length: PITR.purgedAccounts }, (_, i) => accountId(i + 1));
    exec([`DB_URL=postgres://postgres:${password}@primary:5432/postgres`, `IDS=${purged.join(',')}`], ['node', '--input-type=module', '-e', ERASER]);
    const ids = purged.map((id) => `'${id}'`).join(',');
    evidence.purge = { logged: Number(exec([], ['sh', '-c', 'find /copies -name "*.json" | wc -l']).trim()) };
    psql(primary, 'delete from orders;');
    evidence.damage = { ordersAfter: number(primary, 'select count(*) from orders') };
    evidence.damage.applied = evidence.damage.ordersAfter === 0 && evidence.expected.orders > 0;

    const segment = psql(primary, 'select pg_walfile_name(pg_switch_wal())');
    if (!/^[0-9A-F]{24}$/.test(segment)) throw new Error(`WAL 조각 이름을 읽지 못했다: ${segment}`);
    await wait('WAL 보관', PITR.readyTimeoutMs, () => { docker(['exec', primary, 'test', '-f', `/archive/${segment}`]); return true; });
    evidence.archivedThroughDamage = true;

    step('주 서버 정지');
    docker(['stop', '--time', '20', primary]);
    evidence.primaryStopped = docker(['inspect', primary, '--format', '{{.State.Running}}']).trim() === 'false';

    step('시점 복원 시작');
    const restoreStartedAt = now();
    const conf = Buffer.from(recoveryConf(target)).toString('base64');
    const dir = PITR.dataDir;
    stage.run({
      part: 'copy', image: PITR.image, detach: false, user: 'root', volumes: [[backup, '/backup:ro'], [restore, '/var/lib/postgresql']],
      command: ['sh', '-ec', `mkdir -p ${dir} && cp -a /backup/base/. ${dir}/ && echo ${conf} | base64 -d >> ${dir}/postgresql.auto.conf && touch ${dir}/recovery.signal && chown -R postgres:postgres /var/lib/postgresql && chmod 700 ${dir}`],
    });
    stage.run({ part: 'restored', image: PITR.image, network, alias: 'restored', volumes: [[restore, '/var/lib/postgresql'], [archive, '/archive:ro']], command: ['postgres'] });
    await wait('시점 복원', PITR.restoreTimeoutMs, () => ready(restored) && psql(restored, 'select pg_is_in_recovery()') === 'f');
    evidence.recovery = { inRecovery: false, seconds: Math.round((now() - restoreStartedAt) / 100) / 10 };

    step('복원 내용 대조');
    evidence.restored = digest(restored);
    const visible = `select count(*) from account where id in (${ids}) and email is not null`;
    const job = (mode, extra = []) => {
      const env = [
        'PEAKET_ENV=local', 'PEAKET_ERASURE_SERVICE=identity-svc', `PEAKET_ERASURE_MODE=${mode}`, `PEAKET_ERASURE_SINCE=${target}`, 'PEAKET_ERASURE_COPY_DIR=/copies',
        `PEAKET_ERASURE_TARGET_DATABASE_URL=postgres://postgres:${password}@restored:5432/postgres`, ...extra,
      ];
      return jobResult(exec(env, ['node', `${opsAt}/jobs/erasure-reapply.js`]));
    };
    const plan = job('preview');
    // 미리 보기 뒤에 센다: 미리 보기가 무엇이든 지웠으면 여기서 드러난다
    evidence.purge.visibleBeforeReapply = number(restored, visible);

    step('파기 다시 적용');
    const done = job('execute', [`PEAKET_ERASURE_PLAN=${plan.plan}`, `PEAKET_ERASURE_REQUESTED_BY=${randomUUID()}`, `PEAKET_ERASURE_APPROVED_BY=${randomUUID()}`]);
    evidence.purge.reapplied = done.applied;
    evidence.purge.remaining = done.remaining;
    evidence.purge.visibleAfterReapply = number(restored, visible);
    evidence.purge.ordersAfterReapply = number(restored, 'select count(*) from orders');

    step('쓰기 확인');
    evidence.writable = number(restored, 'with i as (insert into orders values (1000000, 1, 1) returning 1) select count(*) from i') === 1;
  } catch (e) {
    evidence.error = failureText(e);
  } finally {
    if (started) {
      step('정리');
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
  const judged = judgePitr(evidence);
  if (evidence.error) {
    judged.reasons = [`도중에 멈췄다: ${evidence.error}`, ...judged.reasons];
    if (judged.verdict === '통과') judged.verdict = '판정 못 함';
  }
  return { runId, ...judged, evidence, timeline };
}
