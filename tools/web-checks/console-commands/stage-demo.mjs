// F-03-7-demo 데모 모드 ops-svc 무대 덧붙임(계획 docs/review/plans/F-03-7-demo.md §3·§5.1·§5.2, 감독 결정 D-1·D-2, ADR-0425).
// stage.mjs가 플래그 PEAKET_CONSOLE_STAGE_DEMO=1일 때만 이 파일을 싣는다(꺼지면 지금 무대와 같다). ops-svc 안의 로직은 하나도 바꿔 끼우지 않고,
// 서버의 데모 판정은 실제 설정값 PEAKET_ENV=demo 하나로 갈린다(devops §4.3 '같은 설정값'). identity·core·bundle은 local 그대로다.
// - 데모 모드 ops-svc는 Kafka가 필수다(제어 토픽 소비·명령 사건 소비자). 무대 Kafka(apache/kafka:3.9.2, KRaft 한 대, 자동 토픽 만들기 끔)를
//   띄우고 ops-svc가 읽는 토픽 다섯을 미리 만든다. 인증은 명시 평문 PEAKET_KAFKA_AUTH=plaintext다(local·ci·demo에서만 받는다, ADR-0425).
//   Kafka 띄우기는 stage-apply.mjs와 같은 꼴이지만 그 파일을 고치지 않으려고 여기 따로 둔다(계획 §7 2).
// - 재인증 jti·테넌트 한도 Redis(demo에서 필수)는 이 덧붙임만 쓰는 Valkey 컨테이너 하나를 둔다. 받는 쪽 넷의 Valkey(100ms 마감)를 나눠 쓰면
//   재인증 확인이 흔들린 일이 있어서다(stage.mjs opsEnvOf 주석, 무대 확인 2026-11-24).
// - 파트너 경로 DB 풀(demo에서 필수): 마이그레이션 뒤 ops DB에 로그인 사용자 하나를 만들어 그룹 역할 ops_partner(ops 마이그레이션 0015)에 넣는다.
//   ops-svc가 시작할 때 그 사용자가 ops_partner이고 특권·표 소유자가 아닌지 본다(assertOpsPartnerRole).
// - 컨테이너 이름은 stage.mjs의 접두사(gate-f034-)를 쓴다. 시작할 때 남은 것을 지우는 removeStaleContainers가 함께 지우고,
//   끝날 때(shutdown·exit) removeContainersSync가 docker rm -f -v로 지운다. Windows에서 Playwright가 무대를 강제로 끝내면 끝날 때의
//   정리가 돌지 못해 남는다(README '데모 무대' 컨테이너 줄). 그때는 다음 시작이나 손으로 지운다.
// - 수사기관 자료 추출 설정(F-03-8-ops): demo는 local·ci가 아니라 ops-svc가 추출 설정 없이는 시작을 멈춘다(complianceExtractionFromEnv).
//   이 흐름은 추출을 부르지 않으므로 무대 밖으로 나가지 않는 흉내 값만 준다(계획 docs/review/plans/F-03-7-demo-fix.md, 감독 결정 D-1·D-3).
//   주소는 듣지 않는 루프백 127.0.0.1:1, 접속기록 읽기 비밀은 실행마다 만든다.
// - Kafka 주소·로그인 비밀번호·접속기록 읽기 비밀은 /stage/status·로그에 싣지 않는다.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEMO_EXTRA_KAFKA_TOPICS, kafkaTopicArgs, V1_KAFKA_TOPICS } from '../../local/v1-objects.mjs';

export const DEMO_FLAG = 'PEAKET_CONSOLE_STAGE_DEMO';
/** 서비스 통합 시험(각 서비스 test-int/kafka.ts)·적용 확인 덧붙임과 같은 Kafka 이미지 */
const KAFKA_IMAGE = 'apache/kafka:3.9.2';
/** 무대 Kafka 브로커 힙 [가정]: stage-apply.mjs와 같은 상한. 무대 레코드는 몇 건이다 */
const KAFKA_BROKER_HEAP = '-Xms256m -Xmx512m';
/** 컨테이너 안 토픽 도구의 힙(kafkaTopicArgs와 같은 크기) [가정] */
const KAFKA_TOOL_HEAP = '-Xms32m -Xmx96m';
const VALKEY_IMAGE = 'valkey/valkey:8.1-alpine';
/** 데모 ops-svc가 읽는 제어 토픽 둘(stream-worker startServiceControlSync). 둘 다 끝까지 읽어야 /ready 200이다 */
const CONTROL_TOPICS = Object.freeze(['control.settings', 'control.sessions-terminated']);
/** kafkaTopicArgs 목록 밖 토픽의 파티션 수 [가정](무대 레코드가 없다) */
const OTHER_TOPIC_PARTITIONS = '1';
/** ops 파트너 경로 로그인 사용자(그룹 역할 ops_partner, 마이그레이션 0015) */
const PARTNER_LOGIN = 'ops_partner_login';
const PARTNER_GROUP = 'ops_partner';
/** 데모 ops-svc의 파드 이름(소비자 그룹·클라이언트 이름) [가정] */
const OPS_POD = 'gate-f037-ops-demo';
/** 추출 흉내 주소 [가정]: 아무도 듣지 않는 루프백 포트 1. gRPC·HTTP 클라이언트는 처음 부를 때 접속하므로 시작은 통과한다 */
const UNUSED_LOOPBACK = '127.0.0.1:1';
/** 추출 흉내 제출 파일 버킷·암호 키 이름 [가정](무대에 S3·KMS는 없다) */
const DEMO_COMPLIANCE_BUCKET = 'gate-demo-compliance';
const DEMO_COMPLIANCE_KMS_KEY_ID = 'alias/gate-demo';

/**
 * 플래그 조합을 본다. 컨테이너를 띄우기 전에 부른다.
 * @param {{ coreEnabled: boolean, applyCheckEnabled: boolean }} flags
 */
export function assertDemoFlags(flags) {
  if (!flags.coreEnabled) throw new Error('PEAKET_CONSOLE_STAGE_DEMO=1은 PEAKET_CONSOLE_STAGE_CORE=1과 함께 쓴다(데모 ops-svc는 core 주소가 필수다)');
  if (flags.applyCheckEnabled) {
    throw new Error("PEAKET_CONSOLE_STAGE_DEMO=1은 PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1과 함께 쓰지 않는다(Kafka가 둘이 되고, 적용 확인의 commander2가 'commander 한 명'인 데모 전제를 깬다)");
  }
}

/**
 * 데모 덧붙임을 만든다. 무대(stage.mjs)의 도우미를 받아 쓴다(이 파일이 stage.mjs를 가져오면 무대가 두 번 뜬다).
 * @param {{
 *   repo: string, containerPrefix: string,
 *   docker: (args: string[], opts?: { timeout?: number }) => string,
 *   log: (line: string) => void,
 *   freePort: () => Promise<number>,
 *   waitFor: (what: string, cond: () => unknown, timeoutMs?: number, intervalMs?: number) => Promise<void>,
 * }} deps
 */
export function createDemoStage(deps) {
  const { repo, containerPrefix, docker, log, freePort, waitFor } = deps;
  const kafka = { id: undefined, port: 0, ready: false };
  const redis = { id: undefined, port: 0 };
  /** 파트너 로그인 주소(비밀번호가 들어 있다. 상태·로그에 싣지 않는다) */
  let partnerUrl;
  const partnerPassword = randomBytes(18).toString('base64url');
  /** 접속기록 읽기 비밀 흉내(실행마다 만든다. 상태·로그에 싣지 않는다) */
  const accessLogReaderPassword = randomBytes(18).toString('base64url');

  const brokers = () => `127.0.0.1:${kafka.port}`;
  const platformUrl = (file) => pathToFileURL(join(repo, 'packages', 'platform', 'dist', file)).href;

  /** ops-svc가 읽는 토픽: 제어 토픽 둘 + 소비자 토픽(이름은 ops-svc 빌드에서 읽는다, 값을 옮겨 적지 않는다) */
  async function opsTopics() {
    const consumers = await import(pathToFileURL(join(repo, 'services', 'ops-svc', 'dist', 'consumers', 'index.js')).href);
    const names = [consumers.OPS_COMMAND_EVENTS_TOPIC, consumers.CS_CASES_REQUESTED_TOPIC, consumers.DATA_ACCESSED_TOPIC];
    if (names.some((t) => typeof t !== 'string' || t === '')) throw new Error('ops-svc 빌드(dist/consumers/index.js)에서 소비자 토픽 이름을 읽지 못했다');
    return [...new Set([...CONTROL_TOPICS, ...names])];
  }

  /** 무대 토픽 목록에 있으면 kafkaTopicArgs(정본 압축 설정 포함)의 브로커 안 명령, 없으면 같은 꼴의 기본 명령 */
  function topicCommand(topic) {
    if (V1_KAFKA_TOPICS.includes(topic) || DEMO_EXTRA_KAFKA_TOPICS.includes(topic)) {
      const args = kafkaTopicArgs(topic);
      const at = args.indexOf('--');
      if (at < 0) throw new Error(`kafkaTopicArgs(${topic})에 '--' 뒤 명령이 없다`);
      return args.slice(at + 1);
    }
    return ['env', `KAFKA_HEAP_OPTS=${KAFKA_TOOL_HEAP}`, 'bin/kafka-topics.sh', '--bootstrap-server', 'localhost:9092', '--create', '--if-not-exists', '--topic', topic, '--partitions', OTHER_TOPIC_PARTITIONS, '--replication-factor', '1'];
  }

  async function startKafka() {
    kafka.port = await freePort();
    const env = {
      KAFKA_NODE_ID: '1',
      KAFKA_PROCESS_ROLES: 'broker,controller',
      // 컨테이너 안 도구는 PLAINTEXT(localhost:9092), 호스트 프로세스(ops-svc)는 EXTERNAL(127.0.0.1:<빈 포트> → 29092)로 붙는다
      KAFKA_LISTENERS: 'PLAINTEXT://:9092,EXTERNAL://:29092,CONTROLLER://:9093',
      KAFKA_ADVERTISED_LISTENERS: `PLAINTEXT://localhost:9092,EXTERNAL://127.0.0.1:${kafka.port}`,
      KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_INTER_BROKER_LISTENER_NAME: 'PLAINTEXT',
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,EXTERNAL:PLAINTEXT',
      KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0',
      // 운영과 같이 자동 토픽 만들기를 끈다(deploy/local/kafka.yaml). 무대가 아래에서 먼저 만든다
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false',
      KAFKA_HEAP_OPTS: KAFKA_BROKER_HEAP,
    };
    const name = `${containerPrefix}kafka-demo-${process.pid}`;
    kafka.id = docker(['run', '-d', '--name', name, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '-p', `127.0.0.1:${kafka.port}:29092`, KAFKA_IMAGE], { timeout: 300_000 });
    const { createKafkaAdmin } = await import(platformUrl('stream-worker.js'));
    await waitFor(
      'Kafka 준비(데모)',
      async () => {
        const admin = createKafkaAdmin({ brokers: [brokers()], clientId: 'gate-f037-demo-wait' });
        try {
          await admin.connect();
          await admin.listTopics();
          return true;
        } catch {
          return false;
        } finally {
          await admin.disconnect().catch(() => undefined);
        }
      },
      120_000,
      500,
    );
    const topics = await opsTopics();
    for (const t of topics) {
      try {
        docker(['exec', '-w', '/opt/kafka', kafka.id, ...topicCommand(t)], { timeout: 90_000 });
      } catch (e) {
        throw new Error(`토픽 ${t}를 만들지 못했다: ${String(e?.stderr ?? e).slice(-800)}`);
      }
    }
    kafka.ready = true;
    log(`데모 Kafka 준비(토픽 ${topics.length}개: ${topics.join(', ')})`);
  }

  async function startRedis() {
    const name = `${containerPrefix}redis-demo-${process.pid}`;
    redis.id = docker(['run', '-d', '--name', name, '-p', '127.0.0.1::6379', VALKEY_IMAGE]);
    const mapped = docker(['port', redis.id, '6379/tcp']).split('\n')[0];
    redis.port = Number(mapped.slice(mapped.lastIndexOf(':') + 1));
    await waitFor(
      'Valkey 준비(데모)',
      () => {
        try {
          return docker(['exec', redis.id, 'valkey-cli', 'ping']) === 'PONG';
        } catch {
          return false;
        }
      },
      60_000,
      200,
    );
  }

  /** PostgreSQL·Valkey와 함께 띄운다: 무대 Kafka(토픽 포함)와 데모 전용 Valkey */
  async function startContainers() {
    await Promise.all([startKafka(), startRedis()]);
  }

  /**
   * ops 마이그레이션 뒤에 부른다: 파트너 경로 로그인 사용자를 만든다(슈퍼유저 psql, 이 무대 컨테이너만)
   * @param {{ id: string, port: number }} postgres
   */
  function createPartnerLogin(postgres) {
    const sql = `CREATE USER ${PARTNER_LOGIN} PASSWORD '${partnerPassword}' NOBYPASSRLS NOSUPERUSER; GRANT ${PARTNER_GROUP} TO ${PARTNER_LOGIN};`;
    docker(['exec', postgres.id, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'ops', '-c', sql]);
    partnerUrl = `postgres://${PARTNER_LOGIN}:${partnerPassword}@127.0.0.1:${postgres.port}/ops`;
    log(`ops 파트너 경로 로그인 사용자를 만들었다(${PARTNER_LOGIN} → ${PARTNER_GROUP})`);
  }

  /**
   * ops-svc에 얹을 데모 값(계획 §3). stage.mjs opsEnvOf의 맨 뒤에 얹어 다시 띄울 때도 같다.
   * PEAKET_CORE_HTTP_URL·PEAKET_INTERNAL_TOKEN은 core 켜기가 준다(그래서 core 켜기를 요구한다).
   * 수사기관 자료 추출 원천 가운데 identity·payment·core 주소는 무대가 이미 준다. 나머지(purchase gRPC·접속기록·제출 파일 저장소)는 흉내 값이다
   */
  function opsEnv() {
    if (!kafka.ready || !redis.id || !partnerUrl) throw new Error('데모 덧붙임이 아직 준비되지 않았다(Kafka·Valkey·파트너 로그인)');
    const redisUrl = `redis://127.0.0.1:${redis.port}`;
    return {
      PEAKET_ENV: 'demo',
      // 무대 프로세스에서 물려받은 NODE_ENV가 production이면 운영으로 본다(packages/platform/src/config.ts)
      NODE_ENV: 'development',
      PEAKET_KAFKA_BROKERS: brokers(),
      PEAKET_KAFKA_AUTH: 'plaintext',
      PEAKET_REAUTH_REDIS_URL: redisUrl,
      PEAKET_TENANT_REDIS_URL: redisUrl,
      PEAKET_PARTNER_DATABASE_URL: partnerUrl,
      PEAKET_POD: OPS_POD,
      HOSTNAME: OPS_POD,
      PEAKET_PURCHASE_GRPC_ADDR: UNUSED_LOOPBACK,
      PEAKET_ACCESS_LOG_CLICKHOUSE_URL: `http://${UNUSED_LOOPBACK}`,
      PEAKET_AL_AUTHORITY_READER_PASSWORD: accessLogReaderPassword,
      PEAKET_COMPLIANCE_BUCKET: DEMO_COMPLIANCE_BUCKET,
      PEAKET_COMPLIANCE_KMS_KEY_ID: DEMO_COMPLIANCE_KMS_KEY_ID,
      PEAKET_COMPLIANCE_S3_ENDPOINT: `http://${UNUSED_LOOPBACK}`,
    };
  }

  function removeContainersSync() {
    for (const c of [kafka, redis]) {
      if (!c.id) continue;
      try {
        docker(['rm', '-f', '-v', c.id]);
      } catch {
        // 이미 없다
      }
      c.id = undefined;
    }
    kafka.ready = false;
  }

  return {
    /** 무대 빌드 검사에 더할 산출물(토픽 이름·Kafka 준비 확인) */
    requiredBuild: () => [join(repo, 'services', 'ops-svc', 'dist', 'consumers', 'index.js'), join(repo, 'packages', 'platform', 'dist', 'stream-worker.js')],
    startContainers,
    createPartnerLogin,
    opsEnv,
    /** Kafka·토픽이 준비됐나(ops-svc 준비는 stage.mjs가 본다) */
    kafkaReady: () => kafka.ready && Boolean(kafka.id),
    removeContainersSync,
  };
}
