// 접속기록 보존 끝 파기 일회 진입점(ops-svc 이미지, OPS-275 잔여, W8-audit2b 계획 §6 'T4 설계', ops 0056).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/access-log-purge.js (package.json 스크립트 access-log:purge)
// 운영은 하루 1회 CronJob(deploy/jobs/access-log-purge.yaml)이 띄운다. DSN의 로그인 역할은 ops_audit_purge_login이고 트랜잭션마다 ops_audit_purge로 바꾼다.
// 접속기록(2년) 다음에 기관에 낸 제출 파일(ops 0107), 기관이 보낸 원본과 요청의 대상자 값(ops 0109), 기관 제공 대장(ops 0086)을 지운다(모두 7년·1년). 하나가 실패해도 나머지는 돈다.
// 파일의 바이트는 PEAKET_COMPLIANCE_BUCKET에서 지운다. 버킷 값이 없으면 파일 파기만 실패로 끝낸다: 행만 지우면 파일이 남은 줄 모른다.
// PEAKET_ACCESS_LOG_PURGE_DRY_RUN이 false가 아니면(기본) 지우지 않고 대상 수만 센다(첫 배포).
// 끝 코드: 0 성공(드라이런 포함), 1 파기 실패, 2 설정 오류.
import { randomUUID } from 'node:crypto';
import { createDatabase, createPlatformLogger, systemClock } from '@peaket/platform';
import { DrizzleAdminDataAccessPurger } from '../modules/audit/index.js';
import { AGENCY_ORIGINALS, ProvisionLedgerPurger, RequestFilePurger, RequestSubjectPurger, S3ComplianceDocumentBlobs, SUBMISSION_FILES } from '../modules/compliance/index.js';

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
  for (const [name, files] of [['제출 파일', SUBMISSION_FILES], ['기관이 보낸 원본', AGENCY_ORIGINALS]] as const) {
    try {
      const bucket = env.PEAKET_COMPLIANCE_BUCKET;
      if (!bucket) throw new Error('PEAKET_COMPLIANCE_BUCKET이 없다');
      const blobs = new S3ComplianceDocumentBlobs({ bucket, ...(env.PEAKET_COMPLIANCE_S3_ENDPOINT ? { endpoint: env.PEAKET_COMPLIANCE_S3_ENDPOINT } : {}) });
      const batchId = randomUUID();
      const run = await new RequestFilePurger(database, blobs, files, { setRole: true }).run({ nowMs: Date.now(), runId: randomUUID(), batchId, dryRun });
      logger.info({ dryRun, ...run, batchId, target: files.target }, `${name} 보존 끝 파기 결과`);
    } catch (err) {
      failed = true;
      logger.error({ err, target: files.target }, `${name} 보존 끝 파기가 실패했다`);
    }
  }
  try {
    const batchId = randomUUID();
    const run = await new RequestSubjectPurger(database, { setRole: true }).run({ nowMs: Date.now(), runId: randomUUID(), batchId, dryRun });
    logger.info({ dryRun, ...run, batchId }, '자료 요청 대상자 값 보존 끝 파기 결과');
  } catch (err) {
    failed = true;
    logger.error({ err }, '자료 요청 대상자 값 보존 끝 파기가 실패했다');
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
