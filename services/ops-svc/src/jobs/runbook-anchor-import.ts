// 비상 런북 앵커를 감사 체인에 넣는 일회 진입점(ops-svc 이미지, ADR-0535, C-T13, RB-08 §5).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/runbook-anchor-import.js (package.json 스크립트 runbook-anchor:import)
// 환경: PEAKET_DATABASE_URL, PEAKET_RUNBOOK_AUDIT_BUCKET, PEAKET_RUNBOOK_COMMANDER_KEYS(비상 Job과 같은 값). PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT는 local·ci만.
// 끝 코드: 0 모두 넣었거나 이미 있다, 1 확인을 통과하지 못한 앵커가 있다(SEV2 runbook-anchor-invalid), 2 설정·저장소·DB 오류로 끝내지 못했다(다시 돌린다).
import { pathToFileURL } from 'node:url';
import { createDatabase, RUNBOOK_KEYS_ENV, runbookOperatorKeysFromEnv } from '@peaket/platform';
import { DrizzleOpsAlertStore } from '../modules/alerts/index.js';
import { auditEnvName } from '../modules/audit/index.js';
import { DrizzleRunbookAnchorLedger, ImportRunbookAnchors, S3RunbookAnchorSource } from '../modules/runbook-anchors/index.js';

type Log = (level: 'info' | 'warn' | 'error', fields: Record<string, unknown>, msg: string) => void;
const consoleLog: Log = (level, fields, msg) => console.log(JSON.stringify({ level, service: 'ops-svc', job: 'runbook-anchor-import', ...fields, msg }));

export async function runbookAnchorImport(env: Readonly<Record<string, string | undefined>>, log: Log = consoleLog): Promise<number> {
  const url = env.PEAKET_DATABASE_URL;
  const bucket = env.PEAKET_RUNBOOK_AUDIT_BUCKET?.trim();
  const rawKeys = env[RUNBOOK_KEYS_ENV];
  const endpoint = env.PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT?.trim() || undefined;
  if (!url || !bucket || !rawKeys) {
    log('error', {}, `PEAKET_DATABASE_URL·PEAKET_RUNBOOK_AUDIT_BUCKET·${RUNBOOK_KEYS_ENV}가 모두 있어야 한다`);
    return 2;
  }
  if (endpoint && !['local', 'ci'].includes(auditEnvName(env))) {
    log('error', {}, 'PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT는 local·ci에서만 쓴다');
    return 2;
  }
  const keys = runbookOperatorKeysFromEnv(rawKeys);
  const database = createDatabase({ url, applicationName: 'ops-svc-runbook-anchor-import', max: 2 });
  // 트랜잭션 도중 끊긴 연결의 error 사건은 받는 곳이 없으면 프로세스를 끝 코드 1(틀린 앵커)로 죽인다. 실패는 끊긴 질의가 알리므로 여기서는 받기만 한다
  database.pool.on('connect', (client) => client.on('error', () => undefined));
  try {
    const run = await new ImportRunbookAnchors({
      source: new S3RunbookAnchorSource({ bucket, ...(endpoint ? { endpoint } : {}) }),
      ledger: new DrizzleRunbookAnchorLedger(database),
      keys,
      alerts: new DrizzleOpsAlertStore(database),
      nowMs: () => Date.now(),
    }).run();
    for (const f of run.failures) log('error', { ...f }, '확인을 통과하지 못해 넣지 않았다');
    if (run.resultMissing.length > 0) log('warn', { commandIds: run.resultMissing }, '결과 기록이 없는 명령이다. 받는 쪽에 적용됐는지 확인한다');
    if (run.unreadable.length > 0) log('error', { commandIds: run.unreadable }, '앵커를 읽지 못한 명령이다. 다시 돌린다');
    log('info', { appended: run.appended, alreadyImported: run.alreadyImported, failed: run.failures.length }, '런북 앵커 편입 결과');
    if (run.unreadable.length > 0) return 2;
    return run.failures.length > 0 ? 1 : 0;
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runbookAnchorImport(process.env).then(
    (code) => process.exit(code),
    (err: unknown) => {
      consoleLog('error', { err: err instanceof Error ? err.name : 'unknown' }, '런북 앵커 편입이 실패했다');
      process.exit(2);
    },
  );
}
