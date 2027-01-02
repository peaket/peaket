// close-runner 시작 파일(docs/features/analytics.md §3.2·§4.1, OPS-240, F-04-6). 쿠버네티스 CronJob(10분마다 [가정], 동시 실행 금지)이 부른다.
//   node dist/main.js run-once [--now <ISO 시각>]   수집 폴더가 있으면 먼저 싣고, 마감 단계·매일 쌓기를 처리한다
//   node dist/main.js load-ref --dir <폴더>          회차 기준 자료 파일만 싣는다
//   node dist/main.js load-archive --event <회차 ID>  보관한 회차의 집계를 비교하려고 archive DB에 싣는다
// 연결은 dbt 프로필과 같은 환경 변수(PEAKET_ANALYTICS_CLICKHOUSE_HOST·_PORT·_USER·_PASSWORD, _SECURE=true면 https)다. --now는 데모 시계·시험용이다.
// 실패한 할 일이 하나라도 있으면 종료 코드 1(CronJob 실패 → 경보), 설정·인자 오류는 2다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ArchiveStore, archiveStoreFromEnv } from './archive-store.js';
import { s3AggregateStore, writeBehaviorAggregates } from './behavior-aggregate.js';
import { type ClickHouse, clickHouseHttp, type ParquetSink, type ParquetSource } from './clickhouse.js';
import { spawnDbt } from './dbt.js';
import { archiveEvents, loadArchivedEvent } from './event-archive.js';
import { loadIntakeDir } from './intake.js';
import { intakeFromEnv, runIntake } from './intake-step.js';
import { readCurrent, readRefs, runOnce } from './runner.js';
import { parseHolidayCalendar } from './schedule.js';
import { statisticsFromEnv } from './statistics.js';

const log = (event: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ service: 'close-runner', at: new Date().toISOString(), ...event })}\n`);

function arg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** load-ref: 회차 기준 자료 폴더 하나만 싣는다 */
async function loadRef(ch: ClickHouse, argv: readonly string[]): Promise<number> {
  const dir = arg(argv, '--dir');
  if (!dir) return 2;
  const out = await loadIntakeDir(ch, dir);
  for (const o of out) log({ kind: 'intake', ...o });
  return out.some((o) => o.result === 'REJECTED') ? 1 : 0;
}

/** 행동의 장기 집계를 쓴다. 실패하면 false다: 마감은 이미 끝났고, 다음 실행이 빠진 날부터 다시 한다 */
async function aggregateBehavior(ch: ParquetSource, now: Date, env: NodeJS.ProcessEnv): Promise<boolean> {
  const bucket = env.PEAKET_CLOSE_AGGREGATE_BUCKET?.trim();
  if (!bucket) {
    log({ kind: 'behavior-aggregate-off', message: 'PEAKET_CLOSE_AGGREGATE_BUCKET이 없어 행동의 장기 집계를 쓰지 않는다' });
    return true;
  }
  const endpoint = env.PEAKET_CLOSE_INTAKE_S3_ENDPOINT?.trim();
  try {
    const days = await writeBehaviorAggregates({ ch, store: s3AggregateStore({ bucket, ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}), ...(endpoint ? { endpoint } : {}) }), now });
    if (days.length > 0) log({ kind: 'behavior-aggregate', days });
    return true;
  } catch (e) {
    // 오류 글에는 주소가 들 수 있어 이름만 남긴다
    log({ kind: 'behavior-aggregate-failed', error: e instanceof Error ? e.name : 'unknown' });
    return false;
  }
}

/** 끝난 회차의 집계를 보관한다. 실패하면 false이고, 다음 실행이 남은 회차와 표부터 다시 한다 */
async function archive(ch: ClickHouse & ParquetSource, store: ArchiveStore, now: Date, holidays: ReadonlySet<string>): Promise<boolean> {
  try {
    const out = await archiveEvents({
      ch,
      store,
      now,
      holidays,
      refs: await readRefs(ch),
      current: await readCurrent(ch),
      // 오류 글에는 주소가 들 수 있어 이름만 남긴다
      onError: (eventId, e) => log({ kind: 'event-archive-failed', eventId, error: e instanceof Error ? e.name : 'unknown' }),
    });
    if (out.archived.length > 0) log({ kind: 'event-archive', eventIds: out.archived });
    return out.failed === 0;
  } catch (e) {
    log({ kind: 'event-archive-failed', error: e instanceof Error ? e.name : 'unknown' });
    return false;
  }
}

/** load-archive: 보관한 회차 하나를 archive DB에 싣는다 */
async function loadArchive(ch: ClickHouse & ParquetSink, argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const eventId = arg(argv, '--event');
  const { store, error } = archiveStoreFromEnv(env);
  if (!eventId || !store) {
    log({ kind: 'config-error', message: error ?? '--event와 보관 자리(PEAKET_CLOSE_ARCHIVE_BUCKET이나 _DIR)가 있어야 한다' });
    return 2;
  }
  const out = await loadArchivedEvent({ ch, store, eventId });
  log({ kind: 'event-archive-load', eventId, ...(out ?? { message: '보관한 집계가 없다' }) });
  return out ? 0 : 1;
}

/** run-once: 수집 자리가 있으면 먼저 싣고, 마감 단계·매일 쌓기를 처리한다. 설정이 모자라면 아무것도 하지 않고 2를 돌려준다 */
async function runClose(ch: ClickHouse & ParquetSource, argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const nowArg = arg(argv, '--now');
  const fixed = nowArg ? new Date(nowArg) : null;
  if (fixed && Number.isNaN(fixed.getTime())) return 2;
  // 운영·스테이징·데모는 아래 설정이 꼭 있어야 한다. local·ci와 PEAKET_ENV가 없는 개발 실행은 없어도 돈다
  const production = env.PEAKET_ENV !== undefined && env.PEAKET_ENV !== 'local' && env.PEAKET_ENV !== 'ci';
  // 공휴일을 모르면 R1·R3 예정(다음 영업일 10시)이 공휴일에 잡힌다. ops-svc·payment-svc와 같게 파일 없이는 시작하지 않는다
  if (production && !env.PEAKET_HOLIDAY_CALENDAR_FILE) {
    log({ kind: 'config-error', missing: ['PEAKET_HOLIDAY_CALENDAR_FILE'] });
    return 2;
  }
  const holidays = env.PEAKET_HOLIDAY_CALENDAR_FILE ? parseHolidayCalendar(readFileSync(env.PEAKET_HOLIDAY_CALENDAR_FILE, 'utf8')) : new Set<string>();
  const projectDir = env.PEAKET_DBT_PROJECT_DIR ?? resolve(fileURLToPath(new URL('../../../data', import.meta.url)));
  const statistics = statisticsFromEnv(env);
  // 가명정보 처리 기록 호출. local·ci는 끈다
  if (!statistics && production) {
    log({ kind: 'config-error', missing: ['PEAKET_OPS_HTTP_URL', 'PEAKET_INTERNAL_TOKEN'] });
    return 2;
  }
  const intake = intakeFromEnv(env);
  if (intake.error) {
    log({ kind: 'config-error', message: intake.error });
    return 2;
  }
  const archiveTo = archiveStoreFromEnv(env);
  if (archiveTo.error) {
    log({ kind: 'config-error', message: archiveTo.error });
    return 2;
  }
  const loaded = intake.source ? await runIntake(intake.ch ?? ch, intake.source, log) : 'OK';
  // 수집을 읽지 못한 채 마감하면 빠진 원천이 빈 값으로 굳는다. 마감 상태를 바꾸지 않고 끝내면 다음 실행이 처음부터 다시 한다(analytics §4.2)
  if (loaded === 'UNAVAILABLE') return 1;
  const outcomes = await runOnce({
    ch,
    dbt: spawnDbt(env.PEAKET_DBT_BIN ?? 'dbt', projectDir, env),
    now: () => fixed ?? new Date(),
    newRunId: randomUUID,
    holidays,
    log,
    ...(statistics ? { statistics } : {}),
  });
  log({ kind: 'close-run-summary', tasks: outcomes.length, failed: outcomes.filter((o) => o.result !== 'DONE').length });
  const closed = outcomes.every((o) => o.result === 'DONE');
  // 마감이 실패한 채 세면 덜 쌓인 실버가 그날의 끝 값으로 굳는다
  const aggregated = closed && (await aggregateBehavior(ch, fixed ?? new Date(), env));
  const archived = archiveTo.store ? await archive(ch, archiveTo.store, fixed ?? new Date(), holidays) : true;
  return loaded === 'REJECTED' || !closed || !aggregated || !archived ? 1 : 0;
}

async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [cmd] = argv;
  const missing = ['PEAKET_ANALYTICS_CLICKHOUSE_HOST', 'PEAKET_ANALYTICS_CLICKHOUSE_USER', 'PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD'].filter((k) => !env[k]);
  if (missing.length) {
    log({ kind: 'config-error', missing });
    return 2;
  }
  const scheme = env.PEAKET_ANALYTICS_CLICKHOUSE_SECURE === 'true' ? 'https' : 'http';
  const ch = clickHouseHttp({
    url: `${scheme}://${env.PEAKET_ANALYTICS_CLICKHOUSE_HOST}:${env.PEAKET_ANALYTICS_CLICKHOUSE_PORT ?? '8123'}`,
    user: env.PEAKET_ANALYTICS_CLICKHOUSE_USER!,
    password: env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD!,
  });
  if (cmd === 'load-ref') return loadRef(ch, argv);
  if (cmd === 'load-archive') return loadArchive(ch, argv, env);
  if (cmd !== 'run-once') {
    log({ kind: 'usage', message: 'run-once [--now ISO] | load-ref --dir <폴더> | load-archive --event <회차 ID>' });
    return 2;
  }
  return runClose(ch, argv, env);
}

main(process.argv.slice(2), process.env).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    log({ kind: 'crash', error: err instanceof Error ? err.message : String(err) });
    process.exitCode = 1;
  },
);
