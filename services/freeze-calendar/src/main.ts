#!/usr/bin/env node
// freeze-calendar 시작 파일(F-02-3, OPS-320, docs/devops.md §8.2).
//   node dist/main.js calendar [--now <ISO>]   승인된 온세일 일정을 읽어 deploy/calendar/freeze.json과 적용할 창·예산을 쓴다(10분 주기)
//   node dist/main.js guard    [--now <ISO>]   창의 자동 중단 시각에 진행 중 롤아웃을 중단한다(1분 주기)
// 일정 파일은 PEAKET_FREEZE_SCHEDULE_FILE(로컬) 또는 PEAKET_FREEZE_SCHEDULE_BUCKET·_KEY(S3)에서 읽는다.
// 실제 ArgoCD·Karpenter·Argo Rollouts 연결과 CronJob·RBAC은 구간 5(INF-020)다.
// 끝 코드: 0 성공, 1 실행 실패, 2 설정·인자 오류(main이 돌려준 값을 process.exitCode로 쓰고, 던진 오류는 ConfigError면 2·그 밖은 1이다).
import { join } from 'node:path';
import { CALENDAR_FILE, RENDER_DIR, fsCalendarWriter, runCalendarOnce } from './calendar.js';
import { ConfigError, DEFAULT_SCHEDULE_KEY, needsBudgetLock, parseEnvName, parseNowArg, requireEnv } from './config.js';
import { runGuardOnce } from './guard.js';
import { FileCalendarSource } from './adapters/file-calendar-source.js';
import { FileRolloutSource } from './adapters/file-rollout-source.js';
import { FileScheduleSource } from './adapters/file-schedule-source.js';
import { LoggingAborter } from './adapters/logging-aborter.js';
import { MimirBudgetSource } from './adapters/mimir-budget-source.js';
import { PushgatewayMetrics } from './adapters/pushgateway.js';
import { S3ScheduleSource } from './adapters/s3-schedule-source.js';

const log = (line: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ service: 'freeze-calendar', at: new Date().toISOString(), ...line })}\n`);

function rootOf(env: NodeJS.ProcessEnv): string {
  return env.PEAKET_FREEZE_ROOT ?? process.cwd();
}

async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [mode] = argv;
  // 환경 이름이 아는 값이 아니면 여기서 멈춘다
  const envName = parseEnvName(env);
  const nowMs = parseNowArg(argv);
  if (nowMs === null) {
    log({ kind: 'usage', message: 'calendar [--now ISO] | guard [--now ISO]' });
    return 2;
  }
  const root = rootOf(env);
  const pushgateway = env.PEAKET_PUSHGATEWAY_URL;
  if (mode === 'calendar') {
    const file = env.PEAKET_FREEZE_SCHEDULE_FILE;
    const source = file
      ? new FileScheduleSource(file)
      : new S3ScheduleSource({
          bucket: requireEnv(env, 'PEAKET_FREEZE_SCHEDULE_BUCKET'),
          key: env.PEAKET_FREEZE_SCHEDULE_KEY ?? DEFAULT_SCHEDULE_KEY,
          ...(env.PEAKET_FREEZE_S3_ENDPOINT ? { endpoint: env.PEAKET_FREEZE_S3_ENDPOINT } : {}),
        });
    const calendarFile = env.PEAKET_FREEZE_CALENDAR_FILE ?? join(root, CALENDAR_FILE);
    const mimirUrl = needsBudgetLock(envName) ? requireEnv(env, 'PEAKET_MIMIR_QUERY_URL') : env.PEAKET_MIMIR_QUERY_URL;
    await runCalendarOnce({
      root,
      source,
      ...(mimirUrl ? { budget: { source: MimirBudgetSource.fromUrl(mimirUrl), previous: () => new FileCalendarSource(calendarFile).read() } } : {}),
      writer: fsCalendarWriter(root),
      calendarFile,
      renderDir: env.PEAKET_FREEZE_RENDER_DIR ?? join(root, RENDER_DIR),
      ...(pushgateway ? { metrics: PushgatewayMetrics.fromUrl(pushgateway, 'freeze-calendar') } : {}),
      now: () => nowMs,
      log,
    });
    return 0;
  }
  if (mode === 'guard') {
    const calendarFile = env.PEAKET_FREEZE_CALENDAR_FILE ?? join(root, CALENDAR_FILE);
    const rolloutsFile = requireEnv(env, 'PEAKET_FREEZE_ROLLOUTS_FILE');
    const run = await runGuardOnce({
      now: () => nowMs,
      calendar: new FileCalendarSource(calendarFile),
      rollouts: new FileRolloutSource(rolloutsFile),
      aborter: new LoggingAborter(log),
      ...(pushgateway ? { metrics: PushgatewayMetrics.fromUrl(pushgateway, 'freeze-guard') } : {}),
      log,
    });
    return run.result === 'failed' ? 1 : 0;
  }
  log({ kind: 'usage', message: 'calendar [--now ISO] | guard [--now ISO]' });
  return 2;
}

main(process.argv.slice(2), process.env).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    if (err instanceof ConfigError) {
      log({ kind: 'config-error', message: err.message });
      process.exitCode = 2;
      return;
    }
    log({ kind: 'crash', message: err instanceof Error ? err.message : String(err) });
    process.exitCode = 1;
  },
);
