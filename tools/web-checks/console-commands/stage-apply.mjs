// F-02-5-close 적용 확인 무대 덧붙임(계획 docs/review/plans/F-02-5-close.md '다섯 상태를 만드는 법'·'공개 인터페이스', 감독 결정 D-2·D-3).
// stage.mjs가 플래그 PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1일 때만 이 파일을 싣는다(꺼지면 지금 무대와 같다). ops-svc 안의 로직은 하나도 바꿔 끼우지 않는다.
// - 실제 Kafka(apache/kafka:3.9.2, KRaft 한 대, 자동 토픽 만들기 끔). 토픽은 tools/local/v1-objects.mjs의 kafkaTopicArgs(정본 압축 설정 포함)를
//   그대로 컨테이너 안 kafka-topics.sh로 돌려 만든다(값을 옮겨 적지 않는다). 컨테이너 안 도구는 localhost:9092, 호스트 프로세스는 127.0.0.1:<빈 포트>로 붙는다.
// - 실제 ops Outbox 릴레이: ops-svc 빌드의 dist/relay-app.js startOpsRelay를 이 프로세스 안에서 부른다(파드 밖이라 Lease는 memoryLeaseApi,
//   통합 시험 f025-apply-check와 같은 조립). 무대가 SQL로 sent_at을 고치지 않는다.
// - 실제 Prometheus: deploy/local/observability.yaml의 이미지(태그·다이제스트 그대로)와 pods 작업의 relabel_configs를 YAML로 읽어 그대로 쓴다.
//   쿠버네티스 파드 탐색 대신 정적 대상 host.docker.internal:<관리 포트>에 파드 탐색이 주는 메타 라벨(__meta_kubernetes_*)을 붙인다.
//   그래서 up은 운영처럼 namespace·pod·app·component만 갖고 service는 갖지 않는다(service 대상 라벨을 더해 up{service} 결함을 덮지 않는다, TR-01·M2).
// - 받는 쪽: bundle 넷(환경 파일의 kafkaBrokers)·core-svc(PEAKET_KAFKA_BROKERS)·trust-svc 둘. 늦는 trust-svc(gate-f025-trust-lag)는
//   아무도 듣지 않는 포트를 브로커로 받아 설정을 읽지 못한다. 관리 포트 /metrics는 답하므로 up 1이고, 내리면 up 0이다.
// - 무대 제어 경로: POST /stage/apply/kafka·prometheus({ paused })는 그 컨테이너만 docker pause·unpause, POST /stage/apply/trust-lag({ running }),
//   GET /stage/apply/control-settings(토픽 동적 설정·파티션 수·처음부터 읽은 키). /stage/status에 applyCheck 칸을 더한다.
// - 컨테이너 이름은 stage.mjs의 접두사(gate-f034-)를 쓴다. 시작할 때 남은 것을 지우는 removeStaleContainers가 함께 지운다.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml, parseAllDocuments, stringify as stringifyYaml } from 'yaml';
import { DEMO_EXTRA_KAFKA_TOPICS, kafkaTopicArgs, V1_KAFKA_TOPICS } from '../../local/v1-objects.mjs';

export const APPLY_CHECK_FLAG = 'PEAKET_CONSOLE_COMMANDS_APPLY_CHECK';
/** 무대 파드의 이름공간(파드 탐색 메타 라벨 __meta_kubernetes_namespace) */
export const APPLY_NAMESPACE = 'gate-f025';
/** /stage/status applyCheck.pods(계획 '공개 인터페이스'). bundle은 서비스마다 관리 포트가 따로라 서비스마다 파드 하나로 본다 */
export const APPLY_PODS = Object.freeze({
  'purchase-svc': 'gate-f025-purchase-svc-0',
  'payment-svc': 'gate-f025-payment-svc-0',
  'core-svc': 'gate-f025-core-svc-0',
  'trust-svc': 'gate-f025-trust-svc-0',
  trustLag: 'gate-f025-trust-lag',
});
/** bundle의 나머지 둘(설정형 명령의 받는 쪽은 아니지만 운영처럼 긁는다) */
const OTHER_BUNDLE_PODS = Object.freeze({ 'queue-svc': 'gate-f025-queue-svc-0', 'admission-ctrl': 'gate-f025-admission-ctrl-0' });
/** 서비스 통합 시험(각 서비스 test-int/kafka.ts)과 같은 Kafka 이미지 */
const KAFKA_IMAGE = 'apache/kafka:3.9.2';
/** 무대 Kafka 브로커 힙 [가정]: 이미지 기본(1GiB)보다 작게. 무대 레코드는 몇십 건이다 */
const KAFKA_BROKER_HEAP = '-Xms256m -Xmx512m';
/** 컨테이너 안 도구(설정 읽기·처음부터 읽기)의 힙. kafkaTopicArgs가 쓰는 값과 같은 크기 [가정] */
const KAFKA_TOOL_HEAP = '-Xms32m -Xmx96m';
const SETTINGS_TOPIC = 'control.settings';
/** 무대 긁기 간격 [가정, 무대 값. 운영 5·15초](계획 '다섯 상태를 만드는 법') */
const SCRAPE_INTERVAL = '1s';
/** 토픽 만들기 JVM을 한 번에 몇 개까지 띄우나 [가정](메모리를 아낀다) */
const TOPIC_CREATE_PARALLEL = 4;

const run = (file, args, opts = {}) =>
  new Promise((resolveP, reject) => {
    execFile(file, args, { encoding: 'utf8', timeout: opts.timeout ?? 120_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else resolveP({ stdout, stderr });
    });
  });

/**
 * 적용 확인 덧붙임을 만든다. 무대(stage.mjs)의 도우미를 받아 쓴다(이 파일이 stage.mjs를 가져오면 무대가 두 번 뜬다).
 * @param {{
 *   repo: string, work: string, logDir: string, containerPrefix: string,
 *   docker: (args: string[], opts?: { timeout?: number }) => string,
 *   log: (line: string) => void,
 *   freePort: () => Promise<number>,
 *   waitFor: (what: string, cond: () => unknown, timeoutMs?: number, intervalMs?: number) => Promise<void>,
 *   statusOf: (url: string) => Promise<number>,
 *   stopChild: (name: string, child: import('node:child_process').ChildProcess, timeoutMs?: number) => Promise<void>,
 * }} deps
 */
export function createApplyStage(deps) {
  const { repo, work, logDir, containerPrefix, docker, log, freePort, waitFor, statusOf, stopChild } = deps;
  const kafka = { id: undefined, port: 0, paused: false };
  const prom = { id: undefined, port: 0, paused: false };
  /** trust-svc 둘의 포트(늦는 파드는 무대 시작 때 정해 Prometheus 설정에 넣고, 띄울 때마다 같은 포트를 쓴다) */
  const trust = { main: undefined, lag: undefined };
  /** @type {Record<string, { name: string, child: import('node:child_process').ChildProcess, output: () => string, exited?: { code: number | null, signal: string | null } }>} */
  const procs = {};
  let relay;
  let relayProducer;
  let relayDatabases = [];
  let valkeyUrl;
  let internalGrpcToken;
  let corePorts;
  /** 늦는 trust-svc가 브로커로 받는 주소(아무도 듣지 않는 포트) */
  let deadBroker;
  let rulesFile;
  const pseudonymKey = randomBytes(32).toString('base64');

  const brokers = () => `127.0.0.1:${kafka.port}`;
  const dockerAsync = (args, timeout = 120_000) => run('docker', args, { timeout });
  const platformUrl = (file) => pathToFileURL(join(repo, 'packages', 'platform', 'dist', file)).href;

  // ── Kafka ────────────────────────────────────────────────────────────────

  /** kubectl용 kafkaTopicArgs에서 브로커 파드 안 명령 부분('--' 뒤)만 꺼내 무대 컨테이너에서 같은 명령을 돌린다 */
  function topicCommand(topic) {
    const args = kafkaTopicArgs(topic);
    const at = args.indexOf('--');
    if (at < 0) throw new Error(`kafkaTopicArgs(${topic})에 '--' 뒤 명령이 없다`);
    return args.slice(at + 1);
  }

  /** 컨테이너 안 Kafka 도구(작업 폴더 /opt/kafka, 브로커 localhost:9092). 힙은 작게 */
  const kafkaTool = (script, args, timeout = 60_000) => dockerAsync(['exec', '-w', '/opt/kafka', kafka.id, 'env', `KAFKA_HEAP_OPTS=${KAFKA_TOOL_HEAP}`, `bin/${script}`, '--bootstrap-server', 'localhost:9092', ...args], timeout);

  async function startKafka() {
    kafka.port = await freePort();
    const env = {
      KAFKA_NODE_ID: '1',
      KAFKA_PROCESS_ROLES: 'broker,controller',
      // 컨테이너 안 도구는 PLAINTEXT(localhost:9092), 호스트 프로세스는 EXTERNAL(127.0.0.1:<빈 포트> → 29092)로 붙는다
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
    const name = `${containerPrefix}kafka-${process.pid}`;
    kafka.id = docker(['run', '-d', '--name', name, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '-p', `127.0.0.1:${kafka.port}:29092`, KAFKA_IMAGE], { timeout: 300_000 });
    const { createKafkaAdmin } = await import(platformUrl('stream-worker.js'));
    await waitFor(
      'Kafka 준비',
      async () => {
        const admin = createKafkaAdmin({ brokers: [brokers()], clientId: 'gate-f025-wait' });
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
    // 무대 프로세스(bundle·core·trust)가 읽거나 쓰는 토픽: v1 무대 목록 + 데모 무대만 더 만드는 토픽(core의 신원 사건·세션 종료)
    const topics = [...new Set([...V1_KAFKA_TOPICS, ...DEMO_EXTRA_KAFKA_TOPICS])];
    for (let i = 0; i < topics.length; i += TOPIC_CREATE_PARALLEL) {
      await Promise.all(
        topics.slice(i, i + TOPIC_CREATE_PARALLEL).map((t) =>
          dockerAsync(['exec', '-w', '/opt/kafka', kafka.id, ...topicCommand(t)], 90_000).catch((e) => {
            throw new Error(`토픽 ${t}를 만들지 못했다: ${String(e?.stderr ?? e).slice(-800)}`);
          }),
        ),
      );
    }
    log(`무대 Kafka 준비(${brokers()}, 토픽 ${topics.length}개: ${topics.join(', ')})`);
  }

  /** control.settings의 동적 설정·파티션 수·처음부터 읽은 키(중복 없이) */
  async function controlSettings() {
    const [configs, describe, keys] = await Promise.all([
      kafkaTool('kafka-configs.sh', ['--entity-type', 'topics', '--entity-name', SETTINGS_TOPIC, '--describe']),
      kafkaTool('kafka-topics.sh', ['--describe', '--topic', SETTINGS_TOPIC]),
      // 처음부터 읽고 10초 [가정] 동안 새 레코드가 없으면 끝난다(끝 코드는 버전마다 다를 수 있어 표준 출력만 읽는다)
      kafkaTool('kafka-console-consumer.sh', ['--topic', SETTINGS_TOPIC, '--from-beginning', '--timeout-ms', '10000', '--property', 'print.key=true', '--property', 'print.value=false'], 90_000).catch(
        (e) => ({ stdout: String(e?.stdout ?? '') }),
      ),
    ]);
    const out = {};
    for (const line of configs.stdout.split(/\r?\n/)) {
      const m = /^\s+([A-Za-z0-9._-]+)=(.*?)\s+sensitive=(?:true|false)\b/.exec(line);
      if (m) out[m[1]] = m[2];
    }
    const pm = /PartitionCount:\s*(\d+)/.exec(describe.stdout);
    if (!pm) throw new Error(`${SETTINGS_TOPIC} 파티션 수를 읽지 못했다`);
    const seen = [...new Set(keys.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && l !== 'null'))];
    return { configs: out, partitions: Number(pm[1]), keys: seen };
  }

  // ── trust-svc 둘 ──────────────────────────────────────────────────────────

  function spawnService(name, cwd, env) {
    const outFile = join(logDir, `${name}.log`);
    const stream = [];
    const child = spawn(process.execPath, ['--import', '@peaket/platform/telemetry/register', 'dist/main.js'], {
      cwd,
      env: { ...process.env, ...env, OTEL_SERVICE_NAME: 'trust-svc', OTEL_TRACES_EXPORTER: 'none' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const collect = (d) => {
      stream.push(String(d));
      if (stream.length > 2000) stream.shift();
      try {
        writeFileSync(outFile, stream.join(''));
      } catch {
        // 로그 파일을 못 써도 무대는 계속한다
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const entry = { name, child, output: () => stream.join(''), exited: undefined };
    child.once('exit', (code, signal) => {
      entry.exited = { code, signal };
    });
    procs[name] = entry;
    return entry;
  }

  function trustEnv(ports, pod, kafkaBrokers) {
    return {
      PEAKET_ENV: 'local',
      PORT: String(ports.app),
      PEAKET_MANAGEMENT_PORT: String(ports.management),
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(ports.grpc),
      PEAKET_POD: pod,
      PEAKET_TRUST_REDIS_URL: valkeyUrl,
      PEAKET_TRUST_RULES_FILE: rulesFile,
      PEAKET_INTERNAL_GRPC_TOKEN: internalGrpcToken,
      // 설정 토픽(control.settings)만 읽는다. 판정 기록 텔레메트리 Kafka(PEAKET_TELEMETRY_KAFKA_BROKERS)는 주지 않아 꺼진다
      PEAKET_KAFKA_BROKERS: kafkaBrokers,
      PEAKET_LOG_LEVEL: 'warn',
      PEAKET_LOG_PSEUDONYM_KEY: pseudonymKey,
    };
  }

  async function startTrustMain() {
    const p = trust.main;
    const entry = spawnService('trust-svc', join(repo, 'services', 'trust-svc'), trustEnv(p, APPLY_PODS['trust-svc'], brokers()));
    // 규칙 파일과 control.settings를 다 읽어야 /ready 200이다
    await waitFor(
      'trust-svc 준비',
      async () => {
        if (entry.exited) throw new Error(`trust-svc가 시작하다 끝났다(code=${entry.exited.code}): ${entry.output().slice(-1500)}`);
        return (await statusOf(`http://127.0.0.1:${p.management}/ready`)) === 200;
      },
      180_000,
      300,
    );
    log(`trust-svc 준비(관리 포트 ${p.management}, 파드 ${APPLY_PODS['trust-svc']})`);
  }

  const lagRunning = () => Boolean(procs['trust-svc-lag'] && !procs['trust-svc-lag'].exited);

  /** 늦는 trust-svc를 띄우거나 내린다. 띄울 때는 관리 포트 /metrics가 200일 때까지(긁힐 수 있을 때까지), 내릴 때는 끝날 때까지 기다린다 */
  async function setTrustLag(running) {
    if (running && !lagRunning()) {
      const p = trust.lag;
      const entry = spawnService('trust-svc-lag', join(repo, 'services', 'trust-svc'), trustEnv(p, APPLY_PODS.trustLag, deadBroker));
      await waitFor(
        '늦는 trust-svc의 /metrics',
        async () => {
          if (entry.exited) throw new Error(`늦는 trust-svc가 시작하다 끝났다(code=${entry.exited.code}): ${entry.output().slice(-1500)}`);
          return (await statusOf(`http://127.0.0.1:${p.management}/metrics`)) === 200;
        },
        120_000,
        200,
      );
      log(`늦는 trust-svc를 띄웠다(관리 포트 ${p.management}, 브로커 ${deadBroker}는 아무도 듣지 않는다)`);
    } else if (!running && procs['trust-svc-lag']) {
      const entry = procs['trust-svc-lag'];
      await stopChild('trust-svc-lag', entry.child);
      await waitFor('늦는 trust-svc 끝남', () => Boolean(entry.exited) || entry.child.exitCode !== null || entry.child.signalCode !== null, 20_000, 100);
      delete procs['trust-svc-lag'];
      log('늦는 trust-svc를 내렸다');
    }
    return { running: lagRunning(), pod: APPLY_PODS.trustLag };
  }

  // ── Prometheus ──────────────────────────────────────────────────────────

  /** deploy/local/observability.yaml에서 Prometheus 이미지와 pods 작업의 relabel_configs를 읽는다(옮겨 적지 않는다) */
  function observability() {
    const file = join(repo, 'deploy', 'local', 'observability.yaml');
    const docs = parseAllDocuments(readFileSync(file, 'utf8')).map((d) => d.toJS());
    const cm = docs.find((d) => d?.kind === 'ConfigMap' && d?.metadata?.name === 'prometheus-config');
    const yml = cm?.data?.['prometheus.yml'];
    if (typeof yml !== 'string') throw new Error(`${file}에 ConfigMap prometheus-config의 prometheus.yml이 없다`);
    const job = (parseYaml(yml)?.scrape_configs ?? []).find((j) => j?.job_name === 'pods');
    if (!job) throw new Error(`${file} prometheus.yml에 job_name: pods 작업이 없다`);
    // 그 작업은 쿠버네티스 파드 탐색이다. 무대는 정적 대상의 메타 라벨로 탐색 결과를 대신한다
    if (!(job.kubernetes_sd_configs ?? []).some((s) => s?.role === 'pod')) throw new Error('pods 작업이 파드 탐색(role: pod)이 아니다');
    if (!Array.isArray(job.relabel_configs) || job.relabel_configs.length === 0) throw new Error('pods 작업에 relabel_configs가 없다');
    const deployment = docs.find((d) => d?.kind === 'Deployment' && d?.metadata?.name === 'prometheus');
    const image = deployment?.spec?.template?.spec?.containers?.find((c) => c?.name === 'prometheus')?.image;
    if (typeof image !== 'string' || !/^prom\/prometheus:[^\s@]+@sha256:[0-9a-f]{64}$/.test(image)) throw new Error(`${file}의 Prometheus 이미지가 prom/prometheus:<태그>@sha256:<다이제스트> 꼴이 아니다: ${image}`);
    return { image, relabel: job.relabel_configs };
  }

  /** 파드 탐색(role: pod)이 그 파드에 주는 메타 라벨(긁기 규칙이 읽는 값). service 라벨은 없다 */
  const metaLabelsOf = (t) => ({
    __meta_kubernetes_pod_annotation_prometheus_io_scrape: 'true',
    __meta_kubernetes_pod_phase: 'Running',
    __meta_kubernetes_pod_annotation_prometheus_io_path: '/metrics',
    __meta_kubernetes_pod_annotation_prometheus_io_port: String(t.port),
    __meta_kubernetes_namespace: APPLY_NAMESPACE,
    __meta_kubernetes_pod_name: t.pod,
    __meta_kubernetes_pod_label_app_kubernetes_io_name: t.app,
    __meta_kubernetes_pod_label_app_kubernetes_io_component: 'api',
  });

  async function startPrometheus(targets) {
    const { image, relabel } = observability();
    const config = {
      global: { scrape_interval: SCRAPE_INTERVAL, evaluation_interval: SCRAPE_INTERVAL },
      scrape_configs: [
        {
          job_name: 'pods',
          scrape_interval: SCRAPE_INTERVAL,
          static_configs: targets.map((t) => ({ targets: [`host.docker.internal:${t.port}`], labels: metaLabelsOf(t) })),
          relabel_configs: relabel,
        },
      ],
    };
    const dir = mkdtempSync(join(tmpdir(), 'peaket-f025-prom-'));
    const file = join(dir, 'prometheus.yml');
    writeFileSync(file, stringifyYaml(config), 'utf8');
    const name = `${containerPrefix}prom-${process.pid}`;
    try {
      prom.id = docker(
        ['create', '--name', name, '-p', '127.0.0.1::9090', '--add-host=host.docker.internal:host-gateway', image, '--config.file=/etc/prometheus/prometheus.yml', '--storage.tsdb.path=/prometheus'],
        { timeout: 300_000 },
      );
      docker(['cp', file, `${prom.id}:/etc/prometheus/prometheus.yml`]);
      docker(['start', prom.id]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const mapped = docker(['port', prom.id, '9090/tcp']).split('\n')[0];
    prom.port = Number(mapped.slice(mapped.lastIndexOf(':') + 1));
    const url = prometheusUrl();
    await waitFor('Prometheus 준비', async () => (await statusOf(`${url}/-/ready`)) === 200, 120_000, 300);
    // 떠 있는 대상(늦는 파드 말고)을 실제로 긁었는지 본다. 긁지 못하면(호스트 방화벽 등) 가짜로 바꾸지 않고 멈춘다(D-2: 감독에게 알린다)
    const want = targets.filter((t) => t.pod !== APPLY_PODS.trustLag).map((t) => t.pod);
    let last = [];
    try {
      await waitFor(
        `Prometheus가 무대 파드 ${want.length}개를 긁음(up 1)`,
        async () => {
          const r = await fetch(`${url}/api/v1/query?query=${encodeURIComponent('up{job="pods"} == 1')}`).catch(() => undefined);
          const body = await r?.json().catch(() => undefined);
          last = (body?.data?.result ?? []).map((x) => x.metric?.pod);
          return want.every((p) => last.includes(p));
        },
        90_000,
        500,
      );
    } catch (e) {
      throw new Error(`${e instanceof Error ? e.message : String(e)}: 긁힌 파드 ${JSON.stringify(last)}(D-2: 실제 Prometheus가 호스트 포트를 긁지 못하면 감독에게 알린다)`);
    }
    log(`무대 Prometheus 준비(${url}, 이미지 ${image}, 대상 ${targets.length}개, 긁기 ${SCRAPE_INTERVAL})`);
  }

  const prometheusUrl = () => (prom.port ? `http://127.0.0.1:${prom.port}` : null);

  // ── ops Outbox 릴레이 ────────────────────────────────────────────────────

  async function startRelay(opsDatabaseUrl) {
    const platform = await import(platformUrl('index.js'));
    const sw = await import(platformUrl('stream-worker.js'));
    const { startOpsRelay } = await import(pathToFileURL(join(repo, 'services', 'ops-svc', 'dist', 'relay-app.js')).href);
    // 운영 릴레이(relay.ts)와 같이 Outbox용·정비용 연결을 따로 둔다. 무대는 ops DB 하나라 같은 주소다
    const database = platform.createDatabase({ url: opsDatabaseUrl, applicationName: 'ops-svc-outbox-relay', max: 2 });
    const maintenanceDatabase = platform.createDatabase({ url: opsDatabaseUrl, applicationName: 'ops-svc-maintenance', max: 2 });
    relayDatabases = [database, maintenanceDatabase];
    relayProducer = sw.createKafkaProducer({ kind: 'outbox-relay', brokers: [brokers()], clientId: 'ops-svc-local-gate-f025-ops-relay' });
    await relayProducer.connect();
    const sink = new Writable({
      write(chunk, _enc, cb) {
        const s = String(chunk);
        if (/"level":(?:50|60)|error|fatal/i.test(s)) log(`ops 릴레이: ${s.slice(0, 500)}`);
        cb();
      },
    });
    relay = await startOpsRelay({
      env: {
        PEAKET_ENV: 'local',
        PEAKET_POD: 'gate-f025-ops-relay-0',
        PEAKET_MANAGEMENT_PORT: '0',
        PEAKET_OUTBOX_DATABASE_URL: opsDatabaseUrl,
        PEAKET_MAINTENANCE_DATABASE_URL: opsDatabaseUrl,
        PEAKET_KAFKA_BROKERS: brokers(),
      },
      database,
      maintenanceDatabase,
      outboxPublisher: sw.kafkaOutboxPublisher(relayProducer),
      leaseApi: platform.memoryLeaseApi(),
      logDestination: sink,
    });
    await waitFor('ops 릴레이가 Lease 리더가 됨', () => relay.isLeader(), 60_000, 200);
    log('ops Outbox 릴레이 준비(memoryLeaseApi, 실제 Kafka 생산자)');
  }

  // ── 무대에 내보이는 것 ───────────────────────────────────────────────────

  async function setPaused(which, paused) {
    const c = which === 'kafka' ? kafka : prom;
    const state = () => docker(['inspect', '-f', '{{.State.Paused}}', c.id]) === 'true';
    if (state() !== paused) docker([paused ? 'pause' : 'unpause', c.id]);
    const now = state();
    if (now !== paused) throw new Error(`${which} 컨테이너를 ${paused ? '멈추지' : '풀지'} 못했다`);
    c.paused = now;
    log(`무대 ${which}를 ${paused ? '멈췄다(docker pause)' : '풀었다(docker unpause)'}`);
    return { paused: now };
  }

  function removeContainersSync() {
    for (const c of [kafka, prom]) {
      if (!c.id) continue;
      try {
        if (c.paused) docker(['unpause', c.id]);
      } catch {
        // 이미 풀렸거나 없다
      }
      try {
        docker(['rm', '-f', '-v', c.id]);
      } catch {
        // 이미 없다
      }
      c.id = undefined;
    }
  }

  return {
    /** 무대 빌드 검사에 더할 산출물 */
    requiredBuild: () => [join(repo, 'services', 'trust-svc', 'dist', 'main.js'), join(repo, 'services', 'ops-svc', 'dist', 'relay-app.js'), join(repo, 'packages', 'platform', 'dist', 'stream-worker.js')],
    startKafka,
    /** bundle 환경 파일(v1EnvFiles)에 줄 Kafka 주소 */
    kafkaBrokers: () => brokers(),
    /** core-svc에 더할 환경 값(설정 토픽 소비와 core 소비자) */
    coreEnv: () => ({ PEAKET_KAFKA_BROKERS: brokers(), PEAKET_POD: APPLY_PODS['core-svc'] }),
    /** ops-svc에 더할 환경 값(적용 확인 질의 주소). 다시 띄울 때도 같다 */
    opsEnv: () => (prometheusUrl() ? { PEAKET_PROMETHEUS_URL: prometheusUrl() } : {}),
    /**
     * 받는 쪽(bundle·core)이 선 뒤, ops-svc 앞에: trust-svc를 띄우고 Prometheus(받는 파드 모두를 대상으로)와 ops 릴레이를 세운다
     * @param {{ bundlePorts: Record<string, any>, corePorts?: { app: number, management: number, grpc: number }, valkeyUrl: string, internalGrpcToken: string, opsDatabaseUrl: string }} o
     */
    async startProbeSide(o) {
      valkeyUrl = o.valkeyUrl;
      internalGrpcToken = o.internalGrpcToken;
      corePorts = o.corePorts;
      const { DEMO_TRUST_RULES } = await import('../../local/demo-objects.mjs');
      rulesFile = join(work, 'trust-rules.json');
      writeFileSync(rulesFile, JSON.stringify(DEMO_TRUST_RULES), { mode: 0o600 });
      trust.main = { app: await freePort(), management: await freePort(), grpc: await freePort() };
      trust.lag = { app: await freePort(), management: await freePort(), grpc: await freePort() };
      deadBroker = `127.0.0.1:${await freePort()}`;
      await startTrustMain();
      const b = o.bundlePorts;
      const targets = [
        { pod: APPLY_PODS['purchase-svc'], app: 'purchase-svc', port: b['purchase-svc'].management },
        { pod: APPLY_PODS['payment-svc'], app: 'payment-svc', port: b['payment-svc'].management },
        { pod: OTHER_BUNDLE_PODS['queue-svc'], app: 'queue-svc', port: b['queue-svc'].management },
        { pod: OTHER_BUNDLE_PODS['admission-ctrl'], app: 'admission-ctrl', port: b['admission-ctrl'].management },
        ...(corePorts ? [{ pod: APPLY_PODS['core-svc'], app: 'core-svc', port: corePorts.management }] : []),
        { pod: APPLY_PODS['trust-svc'], app: 'trust-svc', port: trust.main.management },
        // 늦는 파드는 처음부터 대상에 있다. 프로세스를 띄우고 내리는 것만으로 up이 1·0이 된다
        { pod: APPLY_PODS.trustLag, app: 'trust-svc', port: trust.lag.management },
      ];
      await startPrometheus(targets);
      await startRelay(o.opsDatabaseUrl);
    },
    statusView: () => ({
      enabled: true,
      prometheusUrl: prometheusUrl(),
      coreUrl: corePorts ? `http://127.0.0.1:${corePorts.app}` : null,
      kafkaPaused: kafka.paused,
      prometheusPaused: prom.paused,
      trustLagRunning: lagRunning(),
      pods: APPLY_PODS,
    }),
    /**
     * 무대 제어 경로(/stage/apply/*). 맡은 경로면 답하고 참을 돌려준다
     * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {URL} url
     * @param {{ sendJson: (res: any, status: number, body: unknown) => void, readJson: (req: any) => Promise<any> }} io
     */
    async handle(req, res, url, io) {
      if (!url.pathname.startsWith('/stage/apply/')) return false;
      const what = url.pathname.slice('/stage/apply/'.length);
      if (req.method === 'POST' && (what === 'kafka' || what === 'prometheus')) {
        const body = await io.readJson(req);
        if (typeof body?.paused !== 'boolean') {
          io.sendJson(res, 400, { error: '본문은 { "paused": true|false }다' });
          return true;
        }
        io.sendJson(res, 200, await setPaused(what, body.paused));
        return true;
      }
      if (req.method === 'POST' && what === 'trust-lag') {
        const body = await io.readJson(req);
        if (typeof body?.running !== 'boolean') {
          io.sendJson(res, 400, { error: '본문은 { "running": true|false }다' });
          return true;
        }
        io.sendJson(res, 200, await setTrustLag(body.running));
        return true;
      }
      if (req.method === 'GET' && what === 'control-settings') {
        if (kafka.paused) {
          io.sendJson(res, 503, { error: '무대 Kafka가 멈춰 있다(POST /stage/apply/kafka { "paused": false })' });
          return true;
        }
        io.sendJson(res, 200, await controlSettings());
        return true;
      }
      return false;
    },
    /** 릴레이·trust-svc를 멈추고 컨테이너(Kafka·Prometheus)와 볼륨을 지운다 */
    async close() {
      try {
        await relay?.stop();
      } catch {}
      try {
        await relayProducer?.disconnect();
      } catch {}
      await Promise.race([Promise.allSettled(relayDatabases.map((d) => d.close())), new Promise((r) => setTimeout(r, 3_000).unref())]);
      for (const name of ['trust-svc-lag', 'trust-svc']) {
        try {
          if (procs[name]) await stopChild(name, procs[name].child);
        } catch {}
      }
      removeContainersSync();
    },
    removeContainersSync,
  };
}
