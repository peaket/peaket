// F025-KIND ①②: 로컬 kind(Strimzi Kafka)에서 무대가 쓰는 토픽 만들기 인자(v1-objects.mjs kafkaTopicArgs)로 만든 control.settings가
// 정본의 압축 토픽(키마다 마지막 글만 남기는 게시판)인지 본다(F-02-5-close OPS-300, 계획 docs/review/plans/F-02-5-close.md '판정 항목별 시험'·'감독에게' 7).
// - 정본: ADR-0365 결정 20(cleanup.policy=compact, min.compaction.lag.ms=86400000(1일), delete.retention.ms=604800000(7일)),
//   control-tower §3·§5(control.settings는 Kafka 압축 토픽). 단언 값은 정본에서 시험 안에 적고 코드 상수(KAFKA_TOPIC_CONFIGS)를 가져오지 않는다.
//   파티션 3은 kafkaTopicArgs의 [가정] 값(무대 토픽 공통)이다.
// - ①: 브로커가 보고하는 토픽 설정(kafka-configs.sh --describe --all, 정해진 값과 기본값 모두)과 파티션 수.
// - ②: 압축 정책이 실제로 걸렸는지 브로커 동작으로 본다. 키 있는 레코드는 들어가 처음부터 읽으면 보이고, 키 없는 레코드는 브로커가 거절해
//   읽히지 않는다(생산자 오류 글에 'without key' [가정]: 브로커 RecordError 'Compacted topic cannot accept message without key').
//   시험 레코드 값은 설정 사건 꼴(asyncapi SettingChanged)이고 모르는 종류(F025_KIND_PROBE)·지난 만료라, 뒤에 이 클러스터에서 설정을 읽는 서비스가 떠도
//   읽지 못한 레코드로 세거나 적용하지 않는다.
// - 시작 전에 이름공간 v1·core·purchase가 있으면 멈춘다(설정을 읽는 워크로드가 시험 레코드를 받을 수 있다). 토픽은 지우지 않는다(전용 클러스터를 down으로 지운다).
// - 실행(저장소 뿌리, 로컬만, CI kind 잡에 더하지 않는다: 감독 결정 D-6):
//     PEAKET_CLUSTER=<이름> PEAKET_GATEWAY_BASE_PORT=<포트> node tools/local/cluster.mjs up
//     PEAKET_CLUSTER=<이름> node --test --test-timeout=600000 tools/local/e2e/f025-control-settings-topic.e2e.mjs
//     PEAKET_CLUSTER=<이름> node tools/local/cluster.mjs down
//   PEAKET_CLUSTER가 없으면 cluster.mjs 기본 이름(peaket)이다.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { kafkaTopicArgs } from '../v1-objects.mjs';

const TOPIC = 'control.settings';
/** 정본: ADR-0365 결정 20 */
const COMPACT_CONFIGS = { 'cleanup.policy': 'compact', 'delete.retention.ms': '604800000', 'min.compaction.lag.ms': '86400000' };
/** 무대 토픽 파티션 수 [가정](kafkaTopicArgs) */
const PARTITIONS = 3;
/** 설정 사건을 읽는 워크로드가 사는 이름공간(v1 무대·데모) */
const SETTINGS_READER_NAMESPACES = ['v1', 'core', 'purchase'];
const PROBE_KEY = 'PLATFORM:F025_KIND_PROBE:';
const KUBECTL_TIMEOUT_MS = 180_000;

// cluster.mjs는 불러올 때 PEAKET_CLUSTER로 클러스터와 kubeconfig를 정한다. 값을 먼저 정하고 동적으로 불러 고정 판 kubectl 도우미를 쓴다(f026 e2e와 같은 꼴)
process.env.PEAKET_CLUSTER ||= 'peaket';
const { kubectl, CLUSTER, KUBECONFIG } = await import('../cluster.mjs');
assert.equal(CLUSTER, process.env.PEAKET_CLUSTER, `cluster.mjs가 다른 클러스터를 본다: ${CLUSTER}`);

const kc = (args) => kubectl(args, { timeout: KUBECTL_TIMEOUT_MS, quiet: true }).then((out) => String(out));

// 무대가 토픽을 만드는 그 인자에서 브로커 파드 exec 앞머리와 도구 힙 값을 얻는다(파드·컨테이너 이름을 옮겨 적지 않는다)
const CREATE_ARGS = kafkaTopicArgs(TOPIC);
const EXEC_PREFIX = CREATE_ARGS.slice(0, CREATE_ARGS.indexOf('--') + 1);
const HEAP_ENV = CREATE_ARGS.find((a) => a.startsWith('KAFKA_HEAP_OPTS='));
assert.ok(EXEC_PREFIX.includes('exec') && HEAP_ENV, `kafkaTopicArgs 꼴이 바뀌었다: ${JSON.stringify(CREATE_ARGS)}`);
const HEAP_VALUE = HEAP_ENV.slice('KAFKA_HEAP_OPTS='.length);

/** 브로커 컨테이너 안 sh 한 줄(도구 JVM 힙을 작게). 표준 출력을 돌려준다 */
const inBroker = (script) => kc([...EXEC_PREFIX, 'sh', '-c', `export KAFKA_HEAP_OPTS='${HEAP_VALUE}'; ${script}`]);

/** 설정 사건 꼴의 시험 값(모르는 종류, 이미 지난 만료) */
function probeValue(probe) {
  return JSON.stringify({
    commandId: `f025-kind-${probe}`,
    key: 'F025_KIND_PROBE',
    scope: 'PLATFORM',
    value: { probe },
    expiresAt: 0,
    actor: 'f025-kind-e2e',
    occurredAt: Date.now(),
    eventKey: randomUUID(),
  });
}

/** kafka-configs.sh --describe --all의 '  이름=값 sensitive=…' 줄을 읽는다 */
function describedConfigs(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s+([A-Za-z0-9._-]+)=(.*?)\s+sensitive=(?:true|false)\b/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

before(async () => {
  const ns = JSON.parse(await kc(['get', 'namespaces', '-o', 'json']));
  const present = (ns.items ?? []).map((n) => n.metadata?.name).filter((n) => SETTINGS_READER_NAMESPACES.includes(n));
  assert.deepEqual(present, [], `이름공간 ${present.join('·')}이 있다(설정을 읽는 워크로드가 시험 레코드를 받을 수 있다). 전용 클러스터에서 돌린다(${CLUSTER}, ${KUBECONFIG})`);
  // 무대(v1·demo)가 하는 그대로 만든다(없을 때만 만든다)
  await kc(CREATE_ARGS);
});

test('F025-KIND ① kind Strimzi 브로커에서 kafkaTopicArgs로 만든 control.settings가 압축 설정 셋(compact·1일·7일)과 파티션 3을 갖는다', async () => {
  const configs = describedConfigs(await inBroker(`bin/kafka-configs.sh --bootstrap-server localhost:9092 --entity-type topics --entity-name ${TOPIC} --describe --all`));
  assert.ok(Object.keys(configs).length > 0, '브로커가 토픽 설정을 하나도 보고하지 않았다');
  const picked = Object.fromEntries(Object.keys(COMPACT_CONFIGS).map((k) => [k, configs[k]]));
  assert.deepEqual(picked, COMPACT_CONFIGS);

  const described = await inBroker(`bin/kafka-topics.sh --bootstrap-server localhost:9092 --describe --topic ${TOPIC}`);
  const m = /PartitionCount:\s*(\d+)/.exec(described);
  assert.ok(m, `파티션 수를 읽지 못했다:\n${described}`);
  assert.equal(Number(m[1]), PARTITIONS);
});

test('F025-KIND ② 같은 토픽에 키 있는 레코드는 들어가 처음부터 읽히고, 키 없는 레코드는 브로커가 거절해(without key) 읽히지 않는다', async () => {
  const id = randomUUID();
  const withKey = probeValue(`with-key-${id}`);
  const noKey = probeValue(`no-key-${id}`);

  const keyed = await inBroker(
    `printf '%s\\n' '${PROBE_KEY}|${withKey}' | bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic ${TOPIC} --property parse.key=true --property 'key.separator=|' --producer-property acks=all 2>&1; echo producer-exit=$?`,
  );
  assert.match(keyed, /producer-exit=0/);
  assert.doesNotMatch(keyed, /ERROR|Exception/, `키 있는 레코드를 보내다 오류가 났다:\n${keyed}`);

  const unkeyed = await inBroker(
    `printf '%s\\n' '${noKey}' | bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic ${TOPIC} --producer-property acks=all --producer-property retries=0 2>&1; echo producer-exit=$?`,
  );
  // 압축 토픽이 키 없는 레코드를 거절한 증거(브로커 오류 글)
  assert.match(unkeyed, /without key/i, `키 없는 레코드가 거절되지 않았다:\n${unkeyed}`);

  // 처음부터 읽는다: 키 있는 것만 있다(--timeout-ms 동안 새 레코드가 없으면 끝난다)
  const read = await inBroker(
    `bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic ${TOPIC} --from-beginning --property print.key=true --property 'key.separator=|' --timeout-ms 20000 2>/dev/null; true`,
  );
  const lines = read.split(/\r?\n/).filter((l) => l.trim() !== '');
  const mine = lines.filter((l) => l.includes(id));
  assert.deepEqual(mine, [`${PROBE_KEY}|${withKey}`], `읽은 줄:\n${lines.join('\n')}`);
});
