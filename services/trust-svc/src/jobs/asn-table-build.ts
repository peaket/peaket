// ASN 분류표 만들기 일회 진입점(trust-svc 이미지, ADR-0726, docs/features/bot-defense.md §3.1).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/asn-table-build.js [--accept-large-change] (package.json 스크립트 asn-table:build)
// 하루 1회 CronJob(deploy/jobs/asn-table-build.yaml)이 띄운다.
// 목록 자리: PEAKET_ASN_HOSTING_LIST·PEAKET_ASN_PROXY_LIST(https 주소나 파일). 쓰는 자리: PEAKET_ASN_TABLE_BUCKET이나 PEAKET_ASN_TABLE_FILE.
// 끝 코드: 0 새 판을 씀, 1 목록을 읽지 못했거나 쓸 수 없음(앞 판이 그대로 남는다), 2 설정 오류.
import { asnTableStoreFromEnv, createPlatformLogger, systemClock } from '@peaket/platform';
import { AsnListRejected, asnListSource, buildAsnTable, KOREAN_CARRIERS } from '../modules/asn-table/index.js';

async function main(argv: readonly string[]): Promise<number> {
  const env = process.env;
  const logger = createPlatformLogger({ service: 'trust-svc', env: env.PEAKET_ENV ?? 'local', version: env.PEAKET_VERSION ?? '0.0.0', clock: systemClock, level: 'info' }).child({ job: 'asn-table-build' });
  const store = asnTableStoreFromEnv(env);
  const [hosting, proxy] = [env.PEAKET_ASN_HOSTING_LIST?.trim(), env.PEAKET_ASN_PROXY_LIST?.trim()];
  if (!store || !hosting || !proxy) {
    logger.error({ store: Boolean(store), hosting: Boolean(hosting), proxy: Boolean(proxy) }, 'PEAKET_ASN_HOSTING_LIST, PEAKET_ASN_PROXY_LIST와 쓸 자리(PEAKET_ASN_TABLE_BUCKET이나 PEAKET_ASN_TABLE_FILE)가 있어야 한다');
    return 2;
  }
  try {
    const result = await buildAsnTable({ lists: { hosting: asnListSource(hosting), proxy: asnListSource(proxy) }, carriers: KOREAN_CARRIERS, store, now: new Date(), acceptLargeChange: argv.includes('--accept-large-change') });
    logger.info({ ...result }, 'ASN 분류표를 새로 썼다');
    return 0;
  } catch (e) {
    const detail = e instanceof AsnListRejected ? { list: e.list, reason: e.reason } : { err: e instanceof Error ? e.name : 'unknown' };
    logger.error(detail, 'ASN 분류표를 만들지 못했다. 앞 판을 그대로 쓴다');
    return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(JSON.stringify({ level: 'error', service: 'trust-svc', job: 'asn-table-build', err: err instanceof Error ? err.name : 'unknown', msg: 'ASN 분류표 작업의 설정이 틀렸다' }));
    process.exit(2);
  },
);
