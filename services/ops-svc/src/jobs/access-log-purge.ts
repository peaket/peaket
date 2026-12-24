// 접속기록 보존 끝 파기 일회 진입점(ops-svc 이미지, OPS-275 잔여, W8-audit2b 계획 §6 'T4 설계', ops 0056).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/access-log-purge.js (package.json 스크립트 access-log:purge)
// 운영은 하루 1회 CronJob(deploy/jobs/access-log-purge.yaml)이 띄운다. DSN의 로그인 역할은 ops_audit_purge_login이고 트랜잭션마다 ops_audit_purge로 바꾼다.
// 접속기록(2년) 다음에 기관 제공 대장(7년·1년, ops 0086)을 지운다. 하나가 실패해도 다른 하나는 돈다.
// PEAKET_ACCESS_LOG_PURGE_DRY_RUN이 false가 아니면(기본) 지우지 않고 대상 수만 센다(첫 배포).
// 끝 코드: 0 성공(드라이런 포함), 1 파기 실패, 2 설정 오류.
import { randomUUID } from 'node:crypto';
import { createDatabase, createPlatformLogger, systemClock } from '@peaket/platform';
import { DrizzleAdminDataAccessPurger } from '../modules/audit/index.js';
import { ProvisionLedgerPurger } from '../modules/compliance/index.js';

async function main(): Promise<number> {
  const env = process.env;
  const logger = createPlatformLogger({ service: 'ops-svc', env: env.PEAKET_ENV ?? 'local', version: env.PEAKET_VERSION ?? '0.0.0', clock: systemClock, level: 'info' }).child({ job: 'access-log-purge' });
  const url = env.PEAKET_AUDIT_PURGE_DATABASE_URL;
  if (!url) {
    logger.error({}, 'PEAKET_AUDIT_PURGE_DATABASE_URL이 없다');
    return 2;
  }
  const dryRun = env.PEAKET_ACCESS_LOG_PURGE_DRY_RUN?.trim().toLowerCase() !== 'false';
  const database = createDatabase({ url, applicationName: 'ops-svc-access-log-purge', max: 2 });
  let failed = false;
  try {
    const purger = new DrizzleAdminDataAccessPurger(database, { setRole: true });
    // 배치 ID는 시간 순 UUID가 아니어도 된다(같은 실행의 배치를 묶는 값). 파기 기록과 체인 payload에 같은 값이 남는다
    const run = await purger.run({ nowMs: Date.now(), runId: randomUUID(), batchId: randomUUID(), dryRun, clock: () => Date.now() });
    logger.info({ dryRun: run.dryRun, candidates: run.candidates, purged: run.purged, batchId: run.batchId }, '접속기록 보존 끝 파기 결과');
  } catch (err) {
    failed = true;
    logger.error({ err }, '접속기록 보존 끝 파기가 실패했다');
  }
  try {
    const batchId = randomUUID();
    const run = await new ProvisionLedgerPurger(database, { setRole: true }).run({ nowMs: Date.now(), runId: randomUUID(), batchId, dryRun });
    logger.info({ dryRun, ...run, batchId }, '기관 제공 대장 보존 끝 파기 결과');
  } catch (err) {
    failed = true;
    logger.error({ err }, '기관 제공 대장 보존 끝 파기가 실패했다');
  } finally {
    await database.close();
  }
  return failed ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(JSON.stringify({ level: 'error', service: 'ops-svc', job: 'access-log-purge', err: err instanceof Error ? err.name : 'unknown', msg: '접속기록 보존 끝 파기 잡이 실패했다' }));
    process.exit(2);
  },
);
