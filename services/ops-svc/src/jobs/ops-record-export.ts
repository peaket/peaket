// 운영 명령과 CS 건 내보내기 일회 진입점(ops-svc 이미지, ADR-0703).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/ops-record-export.js (package.json 스크립트 ops-record:export)
// CronJob(deploy/jobs/ops-record-export.yaml)이 30분마다 띄운다. R0 마감(온세일 윈도우 종료 30분 뒤) 전에 그 회차의 명령이 실린다.
// 끝 코드: 0 성공(쓸 회차 0 포함), 1 읽기·쓰기 실패가 하나라도 있음, 2 설정 오류(DB 주소 없음, 수집 버킷·폴더가 없거나 둘 다 있음).
import { createDatabase, createPlatformLogger, systemClock } from '@peaket/platform';
import { DrizzleOpsRecordSource, exportOpsRecords, opsRecordIntakeFromEnv } from '../modules/ops-records/index.js';

async function main(): Promise<number> {
  const env = process.env;
  const logger = createPlatformLogger({
    service: 'ops-svc',
    env: env.PEAKET_ENV ?? 'local',
    version: env.PEAKET_VERSION ?? '0.0.0',
    clock: systemClock,
    level: 'info',
  }).child({ job: 'ops-record-export' });
  const url = env.PEAKET_DATABASE_URL;
  const intake = opsRecordIntakeFromEnv(env);
  if (!url || !intake) {
    logger.error({ databaseUrl: Boolean(url), intake: Boolean(intake) }, 'PEAKET_DATABASE_URL과, PEAKET_ANALYTICS_INTAKE_BUCKET·PEAKET_ANALYTICS_INTAKE_DIR 가운데 하나가 있어야 한다');
    return 2;
  }
  const database = createDatabase({ url, applicationName: 'ops-svc-ops-record-export', max: 1 });
  try {
    const result = await exportOpsRecords({
      source: new DrizzleOpsRecordSource(database),
      intake,
      nowMs: Date.now(),
      onError: (eventId, err) => logger.error({ eventId, err: err instanceof Error ? err.name : 'unknown' }, '한 회차의 운영 기록을 쓰지 못했다'),
    });
    logger.info({ ...result }, '운영 기록 내보내기 결과');
    return result.failed > 0 ? 1 : 0;
  } catch (err) {
    logger.error({ err }, '운영 기록 내보내기가 실패했다');
    return 1;
  } finally {
    await database.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(JSON.stringify({ level: 'error', service: 'ops-svc', job: 'ops-record-export', err: err instanceof Error ? err.name : 'unknown', msg: '운영 기록 내보내기 잡이 실패했다' }));
    process.exit(2);
  },
);
