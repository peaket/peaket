// 텔레메트리 수집기 시작(계획 docs/review/plans/F-01-12-local.md §3, ADR-0439). 앱 포트와 관리 포트를 연다.
// 종료는 SIGTERM에서 두 포트를 닫는다(대기 중인 표본이 없다. 표본은 요청 안에서 지표로 바뀐다).
import { onSigterm } from '@peaket/platform';
import { buildTelemetryIngest, SERVICE } from './ingest-app.js';

const { service } = await buildTelemetryIngest({ env: process.env });
onSigterm(async () => {
  try {
    await service.close();
  } catch (err) {
    process.stderr.write(`${SERVICE} 종료 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
});
await service.listen();
