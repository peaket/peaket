// 백업을 되살린 DB에 파기를 다시 적용하는 일회 진입점(ops-svc 이미지, ADR-0555, RB-10, V-T32).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/erasure-reapply.js (package.json 스크립트 erasure:reapply)
// 환경 값:
//   PEAKET_ERASURE_MODE       preview(기본, 바꾸지 않음) | execute | reconcile(살아 있는 DB와 기록 견주기, 바꾸지 않음)
//   PEAKET_ERASURE_SERVICE    되살린 서비스 이름(예 identity-svc)
//   PEAKET_ERASURE_SINCE      복원 시점(preview·execute) 또는 견주기 시작 시각(reconcile). 시간대가 붙은 ISO 시각
//   PEAKET_ERASURE_TARGET_DATABASE_URL  그 서비스의 DB
//   PEAKET_ERASURE_OPS_DATABASE_URL     ops DB(역할 ops_erasure_reader). ops DB도 잃었으면 비우고 사본만 쓴다
//   PEAKET_ERASURE_COPY_BUCKET          S3 Object Lock 사본(local·ci는 PEAKET_ERASURE_COPY_DIR)
//   PEAKET_ERASURE_PLAN·_REQUESTED_BY·_APPROVED_BY  execute만: 승인한 계획 값과 두 관리 계정 ID
// 끝 코드: 0 성공, 1 덜 지웠거나 어긋남, 2 설정·승인 문제라 아무것도 하지 않음, 3 중간에 실패
import { createDatabase, createPlatformLogger, type Database, systemClock } from '@peaket/platform';
import { DrizzleErasureRecordStore, erasureCopiesFromEnv, ErasureReapply, ErasureRefused } from '../modules/erasure/index.js';

async function main(env: Record<string, string | undefined>): Promise<number> {
  const logger = createPlatformLogger({ service: 'ops-svc', env: env.PEAKET_ENV ?? 'local', version: env.PEAKET_VERSION ?? '0.0.0', clock: systemClock, level: 'info' }).child({ job: 'erasure-reapply' });
  const opened: Database[] = [];
  const open = (url: string, name: string): Database => {
    const database = createDatabase({ url, applicationName: `ops-svc-erasure-${name}`, max: 2 });
    opened.push(database);
    return database;
  };
  const need = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new ErasureRefused(`${name}가 없다`);
    return value;
  };
  try {
    const mode = env.PEAKET_ERASURE_MODE?.trim() || 'preview';
    if (!['preview', 'execute', 'reconcile'].includes(mode)) throw new ErasureRefused('PEAKET_ERASURE_MODE는 preview·execute·reconcile이다');
    const service = need('PEAKET_ERASURE_SERVICE');
    const since = need('PEAKET_ERASURE_SINCE');
    const opsUrl = env.PEAKET_ERASURE_OPS_DATABASE_URL?.trim();
    const copies = erasureCopiesFromEnv(env, () => systemClock.now());
    const target = open(need('PEAKET_ERASURE_TARGET_DATABASE_URL'), 'target');
    const job = new ErasureReapply(target, [...(copies ? [copies] : []), ...(opsUrl ? [new DrizzleErasureRecordStore(open(opsUrl, 'ops'))] : [])], () => systemClock.now());

    if (mode === 'preview') {
      logger.info({ ...(await job.preview(service, since)) }, '파기 다시 적용 미리 보기. 바꾼 것은 없다');
      return 0;
    }
    if (mode === 'reconcile') {
      const { notErased, notRecorded } = await job.reconcile(service, since);
      const ok = notErased.length + notRecorded.length === 0;
      logger[ok ? 'info' : 'error']({ service, notErased: notErased.length, notRecorded: notRecorded.length, examples: [...notErased, ...notRecorded].slice(0, 20) }, '파기 기록 견주기 결과');
      return ok ? 0 : 1;
    }
    const done = await job.execute(service, since, { plan: need('PEAKET_ERASURE_PLAN'), requestedBy: need('PEAKET_ERASURE_REQUESTED_BY'), approvedBy: need('PEAKET_ERASURE_APPROVED_BY') });
    logger[done.result === 'SUCCESS' ? 'info' : 'error']({ service, ...done }, '파기 다시 적용 결과');
    return done.result === 'SUCCESS' ? 0 : 1;
  } catch (err) {
    if (err instanceof ErasureRefused || err instanceof RangeError || (err instanceof Error && err.name === 'PlatformConfigError')) {
      logger.error({ reason: err.message }, '파기를 다시 적용하지 않았다');
      return 2;
    }
    // DB 오류의 글은 매개변수(계정 ID)를 실을 수 있어 종류만 남긴다
    logger.error({ err: err instanceof Error ? err.name : 'unknown', code: (err as { code?: unknown }).code }, '파기 다시 적용이 중간에 실패했다. 다시 돌리면 이어서 한다');
    return 3;
  } finally {
    await Promise.allSettled(opened.map((d) => d.close()));
  }
}

main(process.env).then(
  (code) => process.exit(code),
  () => {
    console.error(JSON.stringify({ level: 'error', service: 'ops-svc', job: 'erasure-reapply', msg: '파기 다시 적용 작업이 실패했다' }));
    process.exit(3);
  },
);
