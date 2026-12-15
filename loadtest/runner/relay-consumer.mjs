// F-08-9-tools-2026-12-14(HOT-480, V-T27·V-T28): 받은 도착을 증거 DB의 f089_received에 모두 남기는 소비자.
// 정본: docs/verification.md §2.5 '구성'(받은 것을 모두 남기고 센다)·V-T27·V-T28. 계획 §2 T2.
// 합본 이미지(peaket/bundle:local) 안에서 node /scripts/relay-consumer.mjs로 돈다. 릴레이와 다른 파드다.
// 다시 온 메시지도 Kafka가 준 파티션·오프셋이 다르므로 그대로 행이 남는다(기본 키 (partition, kafka_offset)).
// 쓰는 쪽이 보낸 값(Outbox payload JSON)에서 id·key·seq·eventKey를 읽고 받은 시각(kafka_ms·received_at)을 적는다.
// 받은 표는 재는 DB(v1)가 아니라 증거 DB(peaket-local PostgreSQL의 f089_evidence)에 쓴다.
import { createRequire } from 'node:module';

const requireFromApp = createRequire(process.env.F089_REQUIRE_BASE ?? '/app/package.json');
const { KafkaJS } = requireFromApp('@confluentinc/kafka-javascript');
const { Pool } = requireFromApp('pg');

const brokers = String(process.env.PEAKET_KAFKA_BROKERS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const topic = process.env.F089_TOPIC ?? 'f089.relay.v1';
const groupId = process.env.F089_GROUP ?? 'peaket-f089-relay-consumer';
const databaseUrl = process.env.F089_EVIDENCE_DATABASE_URL;
if (brokers.length === 0) throw new Error('PEAKET_KAFKA_BROKERS가 없다');
if (typeof databaseUrl !== 'string' || databaseUrl === '') throw new Error('F089_EVIDENCE_DATABASE_URL이 없다');
if (typeof topic !== 'string' || topic === '') throw new Error('F089_TOPIC이 없다');

const pool = new Pool({ connectionString: databaseUrl, max: 2 });
const kafka = new KafkaJS.Kafka({ kafkaJS: { brokers, clientId: 'peaket-f089-relay-consumer' } });
const consumer = kafka.consumer({ kafkaJS: { groupId, sessionTimeout: 30_000 } });
let stopping = false;

/** 받은 메시지 묶음을 한 번에 넣는다. 이미 넣은 (partition, offset)은 건너뛴다(재시작 때 같은 오프셋을 다시 받아도 한 행) */
async function insertRows(rows) {
  if (rows.length === 0) return;
  const values = [];
  const params = [];
  for (const r of rows) {
    const at = params.length;
    values.push(`($${at + 1}, $${at + 2}, $${at + 3}, $${at + 4}, $${at + 5}, $${at + 6}, $${at + 7}, to_timestamp($${at + 8} / 1000.0))`);
    params.push(...r);
  }
  await pool.query(
    `insert into f089_received (partition, kafka_offset, id, key, seq, event_key, kafka_ms, received_at) values ${values.join(', ')} on conflict (partition, kafka_offset) do nothing`,
    params,
  );
}

/** Outbox payload(JSON)에서 보낸 행의 칸을 꺼낸다. 모양이 틀리면 던져 소비자가 조용히 건너뛰지 않게 한다 */
function parsePayload(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');
  const o = JSON.parse(text);
  if (!o || typeof o !== 'object') throw new Error('Outbox payload가 JSON 객체가 아니다');
  const id = String(o.id ?? '');
  const key = String(o.key ?? '');
  const seq = Number(o.seq);
  const eventKey = String(o.eventKey ?? '');
  if (id === '' || key === '' || !Number.isSafeInteger(seq) || seq < 1 || eventKey === '') {
    throw new Error(`Outbox payload에 보낸 행 칸이 없다: ${text.slice(0, 200)}`);
  }
  return { id, key, seq, eventKey };
}

async function main() {
  await consumer.connect();
  await consumer.subscribe({ topics: [topic], fromBeginning: true });
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await consumer.stop();
    } catch {
      // 멈출 것이 없다
    }
    try {
      await consumer.disconnect();
    } catch {
      // 이미 끊겼다
    }
    try {
      await pool.end();
    } catch {
      // 이미 닫혔다
    }
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  await consumer.run({
    autoCommit: true,
    eachBatchAutoResolve: false,
    eachBatch: async ({ batch, resolveOffset, heartbeat, commitOffsetsIfNecessary, isRunning, isStale }) => {
      let rows = [];
      for (const message of batch.messages) {
        if (stopping || !isRunning() || (typeof isStale === 'function' && isStale())) break;
        const o = parsePayload(message.value);
        const receivedMs = Date.now();
        rows.push([batch.partition, Number(message.offset), o.id, o.key, o.seq, o.eventKey, receivedMs, receivedMs]);
        await resolveOffset(message.offset);
        if (rows.length >= 500) {
          await insertRows(rows);
          rows = [];
          await heartbeat();
        }
      }
      await insertRows(rows);
      await commitOffsetsIfNecessary();
    },
  });
}

main().catch(async (e) => {
  process.stderr.write(`relay-consumer: ${e instanceof Error ? e.message : String(e)}\n`);
  try {
    await consumer.disconnect();
  } catch {
    // 이미 끊겼다
  }
  try {
    await pool.end();
  } catch {
    // 이미 닫혔다
  }
  process.exit(1);
});
