// OPS-490 복원 연습 R-PITR: PostgreSQL 컨테이너만으로 도는 가장 작은 시점 복원 무대(기본 백업 + WAL 다시 돌리기).
//
// 정본: docs/verification.md §5.3 'PITR 복원 연습'·V-T32, docs/runbooks/RB-10.md,
//       docs/security/data-classification.md '백업 보존 상한과 파기'(복원하면 파기를 다시 적용한다).
// 계획: docs/review/plans/GAMEDAY-prep-2026-12-24.md.
//
// 차례: 주 서버와 WAL 보관 → 기본 백업 → 백업 뒤 거래 → 복원 시점 기록 → 파기와 잘못된 대량 삭제 → 주 서버 정지
//       → 새 볼륨에 시점 복원 → 복원 시점의 내용과 대조 → 파기 다시 적용 → 읽기·쓰기 확인 → 정리.
// 무대는 이 실행이 새로 만든 컨테이너 둘과 볼륨 넷뿐이다. 이름과 꼬리표가 둘 다 맞을 때만 지운다.
// 네트워크는 쓰지 않고(--network none), 이미지는 받지 않는다(--pull never).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export const PITR = Object.freeze({
  image: 'postgres:18-alpine',
  prefix: 'peaket-gd-pitr-',
  label: 'peaket.gameday.pitr',
  dataDir: '/var/lib/postgresql/18/docker',
  memory: '512m',
  cpus: '1',
  /** 백업 전·백업 뒤 거래 수와 파기할 계정 수. 작은 값이면 된다(시간이 아니라 맞음을 본다) */
  ordersBeforeBackup: 2_000,
  ordersAfterBackup: 500,
  accounts: 50,
  purgedAccounts: 3,
  readyTimeoutMs: 60_000,
  restoreTimeoutMs: 120_000,
});

const RUN_ID = /^[a-z0-9][a-z0-9-]{3,30}$/;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errorText = (e) => (e instanceof Error ? e.message : String(e));

/** 이 실행이 만드는 이름들. 실행 ID가 틀리면 던진다 */
export function pitrNames(runId) {
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error('실행 ID는 소문자·숫자·- 4~31자다');
  const base = `${PITR.prefix}${runId}`;
  return Object.freeze({
    primary: `${base}-primary`,
    restored: `${base}-restored`,
    volumes: Object.freeze({ data: `${base}-data`, archive: `${base}-archive`, backup: `${base}-backup`, restore: `${base}-restore` }),
  });
}

/** 지워도 되는 자원인가: 이름 접두사와 꼬리표 값이 둘 다 이 실행 것이어야 한다 */
export function assertOwned(name, labels, runId) {
  const base = `${PITR.prefix}${runId}-`;
  if (!RUN_ID.test(String(runId)) || !String(name).startsWith(base)) throw new Error(`이 실행의 자원이 아니다(이름): ${name}`);
  if (labels?.[PITR.label] !== runId) throw new Error(`이 실행의 자원이 아니다(꼬리표): ${name}`);
}

/** 컨테이너 실행 인자. 호스트 포트·호스트 폴더를 쓰지 않는다 */
export function runArgs({ name, runId, volumes, env = [], command = [], user, rm = false, detach = true }) {
  const args = ['run', '--pull', 'never', '--network', 'none', '--name', name, '--label', `${PITR.label}=${runId}`, '--memory', PITR.memory, '--cpus', PITR.cpus];
  if (detach) args.push('-d');
  if (rm) args.push('--rm');
  if (user) args.push('--user', user);
  for (const e of env) args.push('-e', e);
  for (const [vol, at] of volumes) {
    if (!vol.startsWith(PITR.prefix)) throw new Error(`이 도구의 볼륨이 아니다: ${vol}`);
    args.push('-v', `${vol}:${at}`);
  }
  return [...args, PITR.image, ...command];
}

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

const verdict = (v, reasons, details = {}) => ({ verdict: v, reasons, ...details });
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
      check(e.purge.visibleAfterReapply === 0, `다시 적용한 뒤에도 개인정보 ${e.purge.visibleAfterReapply}건이 남았다`);
    }
    if (need(count(e.purge.ordersAfterReapply), '파기 뒤 거래 기록 수를 읽지 못했다')) {
      check(e.purge.ordersAfterReapply === target?.orders, '파기를 다시 적용하면서 거래 기록이 바뀌었다');
    }
  }
  if (need(typeof e.writable === 'boolean', '복원한 서버의 쓰기 시험을 하지 않았다')) check(e.writable, '복원한 서버에 쓰지 못했다');
  if (need(typeof e.cleaned === 'boolean', '정리 결과를 확인하지 못했다')) check(e.cleaned, '이 실행의 컨테이너나 볼륨이 남았다');

  const details = { restoreSec: Number.isFinite(e.recovery?.seconds) ? e.recovery.seconds : null };
  if (failed.length) return verdict('미달', [...failed, ...unknown], details);
  if (unknown.length) return verdict('판정 못 함', unknown, details);
  return verdict('통과', [], details);
}

/** 실제 docker 호출. 시험은 가짜를 넘긴다 */
export function dockerRunner(exec = execFileSync) {
  return (args, o = {}) =>
    String(exec('docker', args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...o }) ?? '');
}

/** 이 실행의 꼬리표가 붙은 자원 이름 */
function ownedResources(docker, runId) {
  const filter = ['--filter', `label=${PITR.label}=${runId}`];
  const lines = (s) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return {
    containers: lines(docker(['ps', '-a', ...filter, '--format', '{{.Names}}'])),
    volumes: lines(docker(['volume', 'ls', ...filter, '--format', '{{.Name}}'])),
  };
}

/** 이 실행이 만든 것만 지우고 남은 것이 없는지 다시 읽는다. 여러 번 불러도 된다 */
export function cleanupPitr(docker, runId) {
  pitrNames(runId);
  const problems = [];
  const attempt = (f) => { try { f(); } catch (e) { problems.push(errorText(e)); } };
  const found = ownedResources(docker, runId);
  for (const name of found.containers) attempt(() => { assertOwned(name, { [PITR.label]: runId }, runId); docker(['rm', '-f', '-v', name]); });
  for (const name of found.volumes) attempt(() => { assertOwned(name, { [PITR.label]: runId }, runId); docker(['volume', 'rm', name]); });
  const left = ownedResources(docker, runId);
  return { cleaned: left.containers.length === 0 && left.volumes.length === 0, left: [...left.containers, ...left.volumes], problems };
}

const SCHEMA_SQL = `
create table account (id int primary key, contact text);
create table orders (id int primary key, account_id int not null references account(id), amount int not null);
insert into account select g, 'synthetic-' || g from generate_series(1, ${PITR.accounts}) g;
insert into orders select g, 1 + g % ${PITR.accounts}, 1000 + g from generate_series(1, ${PITR.ordersBeforeBackup}) g;
checkpoint;`;
const DIGEST_SQL = "select count(*) || '|' || coalesce(md5(string_agg(id || ':' || account_id || ':' || amount, ',' order by id)), '') from orders";

/**
 * 연습을 끝까지 돌린다. 던지지 않는다: 도중에 실패하면 거기까지의 증거와 오류로 판정하고, 늘 정리한다.
 * @returns {Promise<{ runId: string, verdict: string, reasons: string[], restoreSec: number|null, evidence: object, timeline: {step: string, at: string}[] }>}
 */
export async function runPitr({ runId, docker = dockerRunner(), sleep = defaultSleep, now = Date.now, log = () => {} }) {
  const names = pitrNames(runId);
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
  const until = async (what, limitMs, probe) => {
    const deadline = now() + limitMs;
    let last = '';
    for (;;) {
      try { if (probe()) return; } catch (e) { last = errorText(e); }
      if (now() >= deadline) throw new Error(`${what}: ${limitMs / 1000}초 안에 되지 않았다${last ? ` (${last.slice(0, 200)})` : ''}`);
      await sleep(300);
    }
  };
  // 처음 뜰 때 이미지가 초기화용 임시 서버를 잠깐 띄운다. 그것을 준비로 잘못 보지 않게 1번 프로세스가 postgres인지도 본다
  const ready = (container) => {
    const pid1 = docker(['exec', container, 'cat', '/proc/1/comm']).trim();
    if (pid1 !== 'postgres') return false;
    return psql(container, 'select 1') === '1';
  };

  let started = false;
  try {
    const existing = ownedResources(docker, runId);
    if (existing.containers.length || existing.volumes.length) throw new Error(`같은 실행 ID의 자원이 이미 있다: ${[...existing.containers, ...existing.volumes].join(', ')}`);
    docker(['image', 'inspect', PITR.image, '--format', '{{.Id}}']);

    step('무대 만들기');
    started = true;
    for (const v of Object.values(names.volumes)) docker(['volume', 'create', '--label', `${PITR.label}=${runId}`, v]);
    const { data, archive, backup, restore } = names.volumes;
    docker(runArgs({ name: `${PITR.prefix}${runId}-init`, runId, rm: true, detach: false, user: 'root', volumes: [[archive, '/archive'], [backup, '/backup']], command: ['chown', 'postgres:postgres', '/archive', '/backup'] }));
    docker(runArgs({
      name: names.primary, runId,
      env: [`POSTGRES_PASSWORD=${randomBytes(18).toString('base64url')}`],
      volumes: [[data, '/var/lib/postgresql'], [archive, '/archive'], [backup, '/backup']],
      command: ['postgres', '-c', 'wal_level=replica', '-c', 'archive_mode=on', '-c', 'archive_command=test ! -f /archive/%f && cp %p /archive/%f'],
    }));
    await until('주 서버 준비', PITR.readyTimeoutMs, () => ready(names.primary));
    psql(names.primary, SCHEMA_SQL);
    evidence.ordersAtBackup = number(names.primary, 'select count(*) from orders');

    step('기본 백업');
    docker(['exec', '--user', 'postgres', names.primary, 'pg_basebackup', '-U', 'postgres', '-D', '/backup/base', '-X', 'none', '-c', 'fast', '--no-password']);

    step('백업 뒤 거래');
    psql(names.primary, `insert into orders select g, 1 + g % ${PITR.accounts}, 1000 + g from generate_series(${PITR.ordersBeforeBackup + 1}, ${PITR.ordersBeforeBackup + PITR.ordersAfterBackup}) g;`);
    evidence.expected = digest(names.primary);
    const target = psql(names.primary, `select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
    evidence.targetTime = target;
    step('복원 시점 기록');
    await sleep(1_100);

    step('파기와 잘못된 대량 삭제');
    // 파기 기록은 복원하는 클러스터와 다른 곳에 둔다(이 도구의 메모리). 개인정보 원문은 넣지 않는다
    const purgeLog = Array.from({ length: PITR.purgedAccounts }, (_, i) => ({ accountId: i + 1, kind: 'WITHDRAWN' }));
    evidence.purge = { logged: purgeLog.length };
    const ids = purgeLog.map((p) => p.accountId).join(',');
    psql(names.primary, `update account set contact = null where id in (${ids});`);
    psql(names.primary, 'delete from orders;');
    evidence.damage = { ordersAfter: number(names.primary, 'select count(*) from orders') };
    evidence.damage.applied = evidence.damage.ordersAfter === 0 && evidence.expected.orders > 0;

    const segment = psql(names.primary, 'select pg_walfile_name(pg_switch_wal())');
    if (!/^[0-9A-F]{24}$/.test(segment)) throw new Error(`WAL 조각 이름을 읽지 못했다: ${segment}`);
    await until('WAL 보관', PITR.readyTimeoutMs, () => { docker(['exec', names.primary, 'test', '-f', `/archive/${segment}`]); return true; });
    evidence.archivedThroughDamage = true;

    step('주 서버 정지');
    docker(['stop', '--time', '20', names.primary]);
    evidence.primaryStopped = docker(['inspect', names.primary, '--format', '{{.State.Running}}']).trim() === 'false';

    step('시점 복원 시작');
    const restoreStartedAt = now();
    const conf = Buffer.from(recoveryConf(target)).toString('base64');
    const dir = PITR.dataDir;
    docker(runArgs({
      name: `${PITR.prefix}${runId}-copy`, runId, rm: true, detach: false, user: 'root',
      volumes: [[backup, '/backup:ro'], [restore, '/var/lib/postgresql']],
      command: ['sh', '-ec', `mkdir -p ${dir} && cp -a /backup/base/. ${dir}/ && echo ${conf} | base64 -d >> ${dir}/postgresql.auto.conf && touch ${dir}/recovery.signal && chown -R postgres:postgres /var/lib/postgresql && chmod 700 ${dir}`],
    }));
    docker(runArgs({ name: names.restored, runId, volumes: [[restore, '/var/lib/postgresql'], [archive, '/archive:ro']], command: ['postgres'] }));
    await until('시점 복원', PITR.restoreTimeoutMs, () => ready(names.restored) && psql(names.restored, 'select pg_is_in_recovery()') === 'f');
    evidence.recovery = { inRecovery: false, seconds: Math.round((now() - restoreStartedAt) / 100) / 10 };

    step('복원 내용 대조');
    evidence.restored = digest(names.restored);
    const visible = `select count(*) from account where id in (${ids}) and contact is not null`;
    evidence.purge.visibleBeforeReapply = number(names.restored, visible);

    step('파기 다시 적용');
    evidence.purge.reapplied = number(names.restored, `with u as (update account set contact = null where id in (${ids}) and contact is not null returning 1) select count(*) from u`);
    evidence.purge.visibleAfterReapply = number(names.restored, visible);
    evidence.purge.ordersAfterReapply = number(names.restored, 'select count(*) from orders');

    step('쓰기 확인');
    evidence.writable = number(names.restored, 'with i as (insert into orders values (1000000, 1, 1) returning 1) select count(*) from i') === 1;
  } catch (e) {
    const stderr = e && typeof e === 'object' && 'stderr' in e ? String(e.stderr ?? '').trim().slice(-400) : '';
    evidence.error = [errorText(e).split('\n')[0], stderr].filter(Boolean).join(' / ');
  } finally {
    if (started) {
      step('정리');
      try {
        const done = cleanupPitr(docker, runId);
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
