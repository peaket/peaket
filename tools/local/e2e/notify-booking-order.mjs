// 알림 kind 무대의 예매 확정 주문 도우미(F-06-8 계획 §15.6, ADR-0421 결정 1). 폴더 마디가 e2e라 시험 파일이다.
// F-06-8(notify-f068.e2e.mjs)과 F-06-9 갈래 B(notify-f069.e2e.mjs)가 같은 S1 확정 주문을 쓴다. 공용 덧씌우기·무대 읽기는 notify-stage.mjs가 맡는다.
// 무대·덧씌우기 준비(assertNotifyStageReady·applyNotifyStage)가 끝난 뒤에만 부른다. 데모 DB는 읽기만 한다(시연 S1 자체가 쓰는 것은 runner.mjs 몫).
//
// 쓰는 법(시험 파일)
//   const fan = await demoFanSession('jimin');                          // 시드 팬 계정 세션 { accountId, accessToken }(identity CreateSession). 토큰은 메모리에만
//   const since = await databaseNow('purchase');                        // 이 시각 뒤에 만든 주문만 '이번 실행의 주문'으로 본다(이 PC와 무대 시계 차이를 피한다)
//   const { order, ranS1 } = await s1ConfirmedOrder({ accountId: fan.accountId, since });
//       // since 뒤에 확정된 그 계정의 주문이 있으면 그대로 쓰고(S1을 다시 돌리지 않는다), 없으면 시연 S1을 한 번 돌려 확정 주문을 찾는다
//       // order: { id, account_id, event_id, status, amount, booking_no, buyer_name, buyer_phone, created_at }
//   const items = await orderItems(order.id);                           // [{ seat_id, tier }]
//   const seats = await orderSeatLabels(order, items);                  // 주문 좌석의 화면 표시 이름 [{ seatId, label, row, number }]
//   const events = await orderOutboxEvents(order.id);                   // purchase Outbox의 trade.orders 값 풀이 [{ format: 'avro'|'json'|'unknown', schemaId, event, sentAt, msgKey }]
//   const held = await heldOrderEvents(order.id);                       // core held_event 가운데 trade.orders 값에 그 주문 ID가 든 행
// S1이 실패하면 runner의 결과 파일(.cache/peaket-tools/demo-artifacts/<실행>/result.json)의 실패 단계·까닭으로 던진다(F-06-1 계획 §12.12 위험 R4)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoAuth, demoUuid, readContract, readSeed } from '../demo-auth.mjs';
import { expandSeatMap } from '../demo-seed.mjs';
import { DEFAULT_ROOT } from '../tools.mjs';
import { demoSqlJson, waitFor } from './notify-stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** 시연 S1 뒤 주문이 CONFIRMED가 되기를 기다리는 한도(S1은 월렛에 ISSUED 표가 보일 때까지 기다리므로 보통 바로 찾는다) */
const CONFIRMED_WAIT_MS = 120_000;

const uuid = (id) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) throw new Error(`UUID가 아니다: ${JSON.stringify(id)}`);
  return String(id);
};
const timestamp = (t) => {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9:.]+(Z|[+-][0-9:]+)?$/.test(String(t))) throw new Error(`시각 글이 아니다: ${JSON.stringify(t)}`);
  return String(t);
};

/** 시드 팬 계정 세션(identity CreateSession, demo-auth.mjs). 액세스 토큰은 메모리에만 둔다 */
export async function demoFanSession(accountKey) {
  const a = await demoAuth('fan', accountKey);
  const accessToken = (a.cookies ?? []).find((c) => c.name === '__Secure-peaket_at')?.value;
  if (!accessToken || !a.accountId) throw new Error(`데모 팬 계정 ${accountKey}의 세션을 만들지 못했다(액세스 토큰·계정 ID 없음)`);
  return { accountKey, accountId: a.accountId, sessionId: a.sessionId, accessToken };
}

/** 데모 DB 시계의 지금(timestamptz 글) */
export async function databaseNow(database = 'purchase') {
  const rows = await demoSqlJson(database, 'select now() as now');
  return timestamp(rows[0]?.now);
}

/** since 뒤에 만든 그 계정의 CONFIRMED 주문 가운데 가장 최근 것(없으면 undefined) */
export async function confirmedDemoOrder({ accountId, since }) {
  const rows = await demoSqlJson(
    'purchase',
    `select id, account_id, event_id, status, amount, booking_no, buyer_name, buyer_phone, created_at from purchase_order where account_id = '${uuid(accountId)}' and status = 'CONFIRMED' and created_at >= '${timestamp(since)}'::timestamptz order by created_at desc limit 1`,
  );
  return rows[0];
}

/** 시연 S1(지민, 회차 E-1)을 한 번 돌린다(tools/local/demo/runner.mjs, 실제 대기열·홀드·결제 시뮬레이터·발권). 통과가 아니면 결과 파일의 실패 단계·까닭으로 던진다 */
export async function runDemoS1() {
  // runner는 Playwright·구매 서명 원본을 싣는다. 무대 없이 이 파일을 읽을 때 싣지 않게 부를 때 가져온다
  const [{ runScenarios }, { SCENARIOS }] = await Promise.all([import('../demo/runner.mjs'), import('../demo/scenarios.mjs')]);
  const scenarios = SCENARIOS.filter((s) => s.id === 'S1');
  if (scenarios.length !== 1) throw new Error('시연 목록(tools/local/demo/scenarios.mjs)에 S1이 하나가 아니다');
  const report = await runScenarios({ repo: REPO, scenarios, contract: readContract(), artifactsDir: join(DEFAULT_ROOT, 'demo-artifacts'), log: (s) => console.log(`[S1] ${s}`) });
  const row = (report.scenarios ?? []).find((r) => r.id === 'S1');
  if (row?.result !== '통과') {
    throw new Error(
      `시연 S1이 통과하지 못했다(이 기능 밖의 무대·시드 문제일 수 있다, F-06-1 계획 §12.12 R4): 단계 ${row?.failedStep ?? '(없음)'} — ${row?.reason ?? '결과 줄 없음'}. 결과 파일 ${join(report.artifactsDir ?? DEFAULT_ROOT, 'result.json').replaceAll('\\', '/')}`,
    );
  }
  return report;
}

/**
 * since 뒤에 확정된 그 계정(S1의 지민)의 주문. 있으면 S1을 다시 돌리지 않고 쓰고(F-06-9 B가 F-06-8의 주문을 같이 쓴다), 없으면 S1을 한 번 돌린 뒤 찾는다.
 * @returns {Promise<{ order: Record<string, any>, ranS1: boolean }>}
 */
export async function s1ConfirmedOrder({ accountId, since }) {
  const existing = await confirmedDemoOrder({ accountId, since });
  if (existing) return { order: existing, ranS1: false };
  await runDemoS1();
  const order = await waitFor(() => confirmedDemoOrder({ accountId, since }), {
    what: `시연 S1 뒤 그 계정의 CONFIRMED 주문(${since} 뒤)`,
    timeoutMs: CONFIRMED_WAIT_MS,
    everyMs: 2_000,
    diagnose: async () =>
      `그 계정의 최근 주문: ${JSON.stringify(await demoSqlJson('purchase', `select id, status, booking_no, created_at from purchase_order where account_id = '${uuid(accountId)}' order by created_at desc limit 5`))}`,
  });
  return { order, ranS1: true };
}

/** 주문 좌석 줄(좌석 ID·등급) */
export const orderItems = (orderId) => demoSqlJson('purchase', `select seat_id, tier from order_item where order_id = '${uuid(orderId)}' order by line_no`);

/**
 * 주문 좌석의 화면 표시 이름(예 R1-1-9). 시드는 core가 저장한 배치본 좌석 ID(UUIDv7)를 쓴다.
 * core DB의 그 회차 공연장 좌석 행(section_key·row_label·number)에서 이름을 만들고,
 * 옛 결정적 좌석 ID(demoUuid('seat:<회차>:<시드 좌석 ID>'))로 만든 이전 주문도 찾는다.
 * 좌석 하나라도 찾지 못하면 던진다(금지 값이 빈 채로 검사가 지나가지 않게).
 * @returns {Promise<{ seatId: string, label: string, row: string, number: number }[]>}
 */
export async function orderSeatLabels(order, items) {
  const eventId = uuid(order.event_id);
  const seed = readSeed();
  const wanted = new Set(items.map((i) => String(i.seat_id)));
  const found = new Map();
  for (const map of seed.seatMaps ?? []) {
    for (const sec of expandSeatMap(seed, map).sections) {
      for (const seat of sec.seats) {
        const id = demoUuid(`seat:${eventId}:${seat.seatId}`);
        if (wanted.has(id) && !found.has(id)) found.set(id, { seatId: id, label: seat.seatId, row: seat.row, number: seat.number });
      }
    }
  }
  const missing = [...wanted].filter((id) => !found.has(id));
  if (missing.length > 0) {
    const ids = missing.map((id) => `'${uuid(id)}'::uuid`).join(', ');
    const rows = await demoSqlJson(
      'core',
      `select s.seat_key, s.section_key, s.row_label, s.number
         from event e join seat s on s.venue_id = e.venue_id
        where e.id = '${eventId}'::uuid and s.seat_key in (${ids})`,
    );
    for (const row of rows) {
      const id = String(row.seat_key);
      const section = String(row.section_key ?? '');
      const rowLabel = String(row.row_label ?? '');
      const rowNo = section && rowLabel.startsWith(section) ? rowLabel.slice(section.length) : rowLabel;
      const label = section ? `${section}-${rowNo}-${row.number}` : `${rowLabel}-${row.number}`;
      if (wanted.has(id) && !found.has(id)) found.set(id, { seatId: id, label, row: rowLabel, number: Number(row.number) });
    }
  }
  const remaining = [...wanted].filter((id) => !found.has(id));
  if (remaining.length > 0) throw new Error(`주문 좌석 ${remaining.join(', ')}의 표시 이름을 core 좌석맵에서 찾지 못했다(시연 주문의 좌석 ID가 아니다)`);
  return items.map((i) => found.get(String(i.seat_id)));
}

let orderEventType;
/** 계약 docs/api/avro/peaket/trade/OrderEvent.avsc로 Avro 본문을 푸는 형(platform이 쓰는 avsc 판을 빌린다, 새 패키지 없음) */
function orderEventAvro() {
  if (!orderEventType) {
    const avsc = createRequire(join(REPO, 'packages', 'platform', 'package.json'))('avsc');
    orderEventType = avsc.Type.forSchema(JSON.parse(readFileSync(join(REPO, 'docs', 'api', 'avro', 'peaket', 'trade', 'OrderEvent.avsc'), 'utf8')));
  }
  return orderEventType;
}

/**
 * trade.orders 값 하나를 푼다. Confluent 꼴(첫 바이트 0 + 스키마 ID 4바이트)이면 계약 스키마로 본문을 풀고, 아니면 JSON으로 읽어 본다.
 * 제품 읽개(core order-event-reader)를 쓰지 않는다(같은 쪽이 만들고 푸는 시험이 되지 않게).
 */
export function decodeOrderValue(bytes, extra = {}) {
  if (bytes.length >= 5 && bytes[0] === 0) {
    const schemaId = bytes.readUInt32BE(1);
    try {
      return { format: 'avro', schemaId, event: orderEventAvro().fromBuffer(bytes.subarray(5)), ...extra };
    } catch (e) {
      return { format: 'avro', schemaId, error: e instanceof Error ? e.message : String(e), ...extra };
    }
  }
  try {
    return { format: 'json', event: JSON.parse(bytes.toString('utf8')), ...extra };
  } catch {
    return { format: 'unknown', ...extra };
  }
}

/** purchase Outbox의 trade.orders 값 가운데 그 주문 ID가 든 것(차례대로) */
export async function orderOutboxEvents(orderId) {
  const rows = await demoSqlJson('purchase', `select encode(payload, 'base64') as payload, msg_key, sent_at from outbox where topic = 'trade.orders' and position(convert_to('${uuid(orderId)}', 'UTF8') in payload) > 0 order by seq`);
  return rows.map((r) => decodeOrderValue(Buffer.from(String(r.payload), 'base64'), { msgKey: r.msg_key, sentAt: r.sent_at }));
}

/** core held_event(보류 표) 가운데 trade.orders 값에 그 주문 ID가 든 행(두 소비자 그룹 모두) */
export const heldOrderEvents = (orderId) =>
  demoSqlJson(
    'core',
    `select topic, partition, kafka_offset::text as kafka_offset, event_key, business_key, left(error, 300) as error, held_at, reprocessed_at from held_event where topic = 'trade.orders' and value is not null and position(convert_to('${uuid(orderId)}', 'UTF8') in value) > 0 order by held_at`,
  );
