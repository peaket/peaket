// ops-svc의 Outbox 릴레이 프로세스 시작(BAT-360 OPS-290, ADR-0349 결정 5, ADR-0116 결정 1·2, 서비스 뼈대 packages/platform/template/src/relay.ts와 같은 꼴).
// 서비스와 같은 이미지를 다른 시작 명령으로 띄운다: node --import @peaket/platform/telemetry/register dist/relay.js(배포 `ops-svc-outbox-relay`는 구간 5).
// 운영 명령의 설정 사건(control.settings)을 ops DB Outbox에서 Kafka로 보낸다. 조립은 relay-app.ts의 startOpsRelay이고, 이 파일은 연결을 만들고 닫는다.
import { createDatabase, inClusterLeaseApi, kafkaAuthFromEnv, loadOutboxRelayProcessConfig, memoryLeaseApi, onSigterm } from '@peaket/platform';
import { createKafkaProducer, kafkaOutboxPublisher } from '@peaket/platform/stream-worker';
import { OPS_RELAY_SERVICE, startOpsRelay } from './relay-app.js';

const SERVICE = OPS_RELAY_SERVICE;
const config = loadOutboxRelayProcessConfig(SERVICE, process.env);
const env = process.env.PEAKET_ENV ?? 'local';

// 릴레이 역할(ops_outbox_relay: Outbox 읽기·sent_at 고치기만, 마이그레이션 0024)과 정비 역할(PgBouncer를 거치지 않는 주소)을 따로 받는다(docs/data.md §4의 7번)
const database = createDatabase({ url: config.outboxDatabaseUrl, applicationName: `${SERVICE}-outbox-relay`, max: 2 });
const maintenanceDatabase = createDatabase({ url: config.maintenanceDatabaseUrl, applicationName: `${SERVICE}-maintenance`, max: 2 });
// 운영은 MSK IAM: 작업자 전용 역할을 세션 이름 `<서비스>-outbox-relay-<환경>`으로 맡는다(PEAKET_KAFKA_AUTH=msk-iam, docs/streaming.md §2.6)
const producer = createKafkaProducer({ kind: 'outbox-relay', brokers: config.kafkaBrokers, clientId: `${SERVICE}-${env}-${config.pod}`, auth: kafkaAuthFromEnv(`${SERVICE}-outbox-relay`) });
await producer.connect();

const relay = await startOpsRelay({
  database,
  maintenanceDatabase,
  outboxPublisher: kafkaOutboxPublisher(producer),
  // 로컬 호스트 실행에는 쿠버네티스 API가 없으므로 프로세스 안 Lease를 쓴다(purchase-svc 릴레이와 같은 규칙. 운영·파드 안은 inClusterLeaseApi)
  leaseApi: (env === 'local' || env === 'ci') && !process.env.KUBERNETES_SERVICE_HOST ? memoryLeaseApi() : inClusterLeaseApi(config.leaseName),
});

// 종료: 보내던 묶음을 마치고 Lease를 놓은 뒤 연결을 닫는다(종료 대기 30초 안, docs/devops.md §6.4).
// 처리기는 시작 바로 뒤에 붙인다(관리 포트를 여는 중에 SIGTERM이 와도 Lease를 놓고 끝나게)
let closing = false;
const shutdown = async (why: string, code: number) => {
  if (closing) return;
  closing = true;
  try {
    await relay.stop();
    await producer.disconnect();
    // 풀 닫기는 쓰이는 연결이 돌아오기를 기다린다. 아직 도는 문장이 있어도 3초 [가정] 뒤에는 끝낸다
    await Promise.race([Promise.all([database.close(), maintenanceDatabase.close()]), new Promise((r) => setTimeout(r, 3_000).unref())]);
  } catch (err) {
    console.error(JSON.stringify({ kind: 'outbox-relay', msg: `${why} 뒤 끝내기 실패`, err: err instanceof Error ? err.name : 'unknown' }));
    code = 1;
  }
  process.exit(code);
};
// SIGTERM은 공용 처리기로 한 번만 받는다(두 번째 SIGTERM이 마무리를 끊지 않게, BUILD_ORDER BAS-080)
onSigterm(() => shutdown('SIGTERM', 0));
process.once('SIGINT', () => void shutdown('SIGINT', 0));

try {
  await relay.listen();
} catch (err) {
  // 관리 포트를 열지 못하면(포트 충돌 등) 반복을 멈추고 Lease를 놓은 뒤 실패로 끝낸다(Lease 기간을 기다리게 하지 않는다)
  console.error(JSON.stringify({ kind: 'outbox-relay', msg: '관리 포트를 열지 못했다', err: err instanceof Error ? err.name : 'unknown' }));
  await shutdown('listen 실패', 1);
}
