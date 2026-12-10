// 접속기록 하루 탐지 일회 진입점(ops-svc 이미지, OPS-275, ADR-0405 결정 5).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/access-review-sweep.js (package.json 스크립트 access-review:sweep)
// 운영은 하루 1회 CronJob(deploy/jobs/access-review.yaml)이 띄운다. 실행 결과는 access_review_run에 남고 지표는 상시 파드가 낸다.
// 끝 코드: 0 성공·건너뜀(점검자 없음은 SKIPPED 기록과 26시간 경보가 잡는다), 1 탐지 실패, 2 설정 오류(DB 주소 없음·근무 일정·허용 IP 글이 틀림).
import { randomUUID } from 'node:crypto';
import { createDatabase, createPlatformLogger, systemClock } from '@peaket/platform';
import { GrpcIdentityAdminAccounts } from '../modules/admin-accounts/index.js';
import { DrizzleAccessReviewStore, IdentityAccessReviewers, accessReviewPolicyFromEnv, type AccessReviewPolicy } from '../modules/access-review/index.js';
import { DrizzleAdminDataAccessStore } from '../modules/audit/index.js';
import { DrizzleComplianceRecords } from '../modules/compliance/index.js';
import { AccessReviewSweepJob } from './access-review.js';

async function main(): Promise<number> {
  const env = process.env;
  const logger = createPlatformLogger({
    service: 'ops-svc',
    env: env.PEAKET_ENV ?? 'local',
    version: env.PEAKET_VERSION ?? '0.0.0',
    clock: systemClock,
    level: 'info',
  }).child({ job: 'access-review-sweep' });
  const url = env.PEAKET_DATABASE_URL;
  if (!url) {
    logger.error({}, 'PEAKET_DATABASE_URL이 없다');
    return 2;
  }
  const database = createDatabase({ url, applicationName: 'ops-svc-access-review-sweep', max: 2 });
  const store = new DrizzleAccessReviewStore(database);
  try {
    let policy: AccessReviewPolicy;
    try {
      policy = accessReviewPolicyFromEnv(env);
    } catch (err) {
      // 틀린 설정은 조용히 규칙을 끄지 않는다: 실패로 남겨 경보가 잡게 한다(오류 글에 설정 값은 없다)
      const now = Date.now();
      await store.recordRun({ runId: randomUUID(), runner: 'CRONJOB', result: 'FAILURE', reason: 'CONFIG_INVALID', findingsCreated: 0, findingsSkipped: 0, rulesUnconfigured: [], startedAtMs: now, finishedAtMs: now });
      logger.error({ err: err instanceof Error ? err.message : 'unknown' }, '접속기록 점검 설정이 올바르지 않다');
      return 2;
    }
    const identityUrl = env.PEAKET_IDENTITY_GRPC_URL;
    const job = new AccessReviewSweepJob({
      access: new DrizzleAdminDataAccessStore(database),
      records: new DrizzleComplianceRecords(database),
      // identity가 없는 local만 고정 점검자 환경 값으로 물러난다
      ...(identityUrl ? { reviewers: new IdentityAccessReviewers(new GrpcIdentityAdminAccounts(identityUrl)) } : { reviewerId: env.PEAKET_ACCESS_REVIEW_REVIEWER }),
      policy,
      evidence: store,
      runs: store,
      runner: 'CRONJOB',
      logger,
    });
    const run = await job.runOnce(Date.now());
    logger.info({ result: run.result, period: run.period, findingsCreated: run.findingsCreated, findingsSkipped: run.findingsSkipped, rulesUnconfigured: run.rulesUnconfigured }, '접속기록 하루 탐지 결과');
    return 0;
  } catch (err) {
    logger.error({ err }, '접속기록 하루 탐지가 실패했다');
    return 1;
  } finally {
    await database.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(JSON.stringify({ level: 'error', service: 'ops-svc', job: 'access-review-sweep', err: err instanceof Error ? err.name : 'unknown', msg: '접속기록 하루 탐지 잡이 실패했다' }));
    process.exit(2);
  },
);
