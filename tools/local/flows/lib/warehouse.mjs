// 분석 저장소: 서버가 낸 기록이 쌓였는지 보고, 시험 회차 하나만 마감한다.
// 마감은 dev-stack이 1분마다 부르는 실행기(close-runner)와 같은 코드·계정·dbt를 쓴다. 다만 예정 시각(공연 뒤 영업일)을 기다리지 않고
// 그 회차의 마감만 바로 부른다. 시각을 앞당겨 실행기 전체를 돌리면 소유자의 다른 회차까지 마감되기 때문이다.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { closeEnv, DBT_INSTALL, dbtBin, grantReaders } from '../../dev-warehouse.mjs';
import { lit } from './stage.mjs';
import { waitFor } from './wait.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
/** 회차 기준 자료는 core-svc 릴레이가 10분마다 쓰고, 개발 서버가 1분마다 싣는다 */
const REFERENCE_TIMEOUT_MS = 13 * 60_000;

/** 원천 표 하나에서 이 회차의 줄을 record 이름마다 센다 */
export async function countRecords(stage, table, eventId) {
  const rows = await stage.clickhouse.rows(`SELECT record, toUInt32(uniqExact(kafka_topic, kafka_partition, kafka_offset)) AS n FROM bronze.${table} WHERE event_id = ${lit(eventId)} GROUP BY record ORDER BY record`);
  return Object.fromEntries(rows.map((r) => [r.record, Number(r.n)]));
}

/** 이 회차의 원천 기록(보낸 차례대로). payload를 풀어 돌려준다 */
export async function readRecords(stage, table, eventId) {
  const rows = await stage.clickhouse.rows(`SELECT record, payload FROM bronze.${table} WHERE event_id = ${lit(eventId)} ORDER BY kafka_topic, kafka_partition, kafka_offset`);
  return rows.map((r) => ({ record: r.record, ...JSON.parse(r.payload) }));
}

/** 회차 기준 자료(회차 시각·좌석 수·등급 가격)가 실릴 때까지 기다린다. 없으면 마감할 회차를 모른다 */
export function waitForReference(stage, eventId) {
  return waitFor(
    '회차 기준 자료',
    async () => {
      const [row] = await stage.clickhouse.rows(
        `SELECT (SELECT count() FROM bronze.brz_ref_event WHERE event_id = ${lit(eventId)}) AS events, (SELECT sum(seat_count) FROM bronze.brz_ref_seat_map WHERE event_id = ${lit(eventId)}) AS seats`,
      );
      return Number(row.events) > 0 && Number(row.seats) > 0 ? { seats: Number(row.seats) } : undefined;
    },
    { timeoutMs: REFERENCE_TIMEOUT_MS, everyMs: 5_000 },
  );
}

/**
 * 이 회차를 마감한다. 정산서와 견주는 것은 마지막 단계 R3뿐이다
 * @param {{ stageName?: 'R0' | 'R1' | 'R2' | 'R3', modelRoot?: string }} [o] modelRoot는 dbt 모델을 읽을 폴더(기본은 서버 폴더). 고친 모델을 서버에 반영하기 전에 볼 때 준다
 * @returns {Promise<{ result: string, detail: string, qualityFailed: string[], runId: string }>}
 */
export async function closeEvent(stage, eventId, { stageName = 'R3', modelRoot = stage.serverRoot } = {}) {
  const { serverRoot, secrets } = stage;
  const dbt = dbtBin(serverRoot);
  if (dbt === undefined) throw new Error(`dbt가 없습니다. 서버 폴더에서 한 번 설치합니다: ${DBT_INSTALL}`);
  const dist = (file) => import(pathToFileURL(join(serverRoot, 'services', 'close-runner', 'dist', file)).href);
  const [{ ensureRunLog, runTask }, { clickHouseHttp }, { spawnDbt }] = await Promise.all([dist('runner.js'), dist('clickhouse.js'), dist('dbt.js')]);

  const outputDir = join(REPO, '.cache', 'flows', 'dbt');
  mkdirSync(outputDir, { recursive: true });
  const url = new URL(stage.env('ops').PEAKET_RT_CLICKHOUSE_URL);
  const password = secrets.clickhousePassword;
  const env = { ...process.env, ...closeEnv({ root: modelRoot, dbt, clickhousePort: url.port, password, intakeDir: '', outputDir }) };
  const ch = clickHouseHttp({ url: url.origin, user: env.PEAKET_ANALYTICS_CLICKHOUSE_USER, password });
  await ensureRunLog(ch);
  const task = { eventId, stage: stageName, kind: 'STAGE', due: new Date() };
  const outcome = await runTask({ ch, dbt: spawnDbt(dbt, join(modelRoot, 'data'), env), now: () => new Date(), newRunId: () => randomUUID(), holidays: new Set(), log: () => {} }, task, null, null);
  // dbt가 표와 뷰를 새로 만들면 읽는 계정의 권한이 없다
  if (outcome.result === 'DONE') await grantReaders({ root: modelRoot, exec: stage.clickhouse.exec });
  return outcome;
}

/** 마감한 판의 판매·환급 합(골드). 지금 판만 읽는다 */
export async function closedTotals(stage, eventId, runId) {
  const where = `event_id = ${lit(eventId)} AND run_id = ${lit(runId)}`;
  const [sales] = await stage.clickhouse.rows(`SELECT toInt64(sum(sales_amount) - sum(reversed_amount)) AS amount, toInt64(sum(sold_seats)) AS sold, toInt64(sum(returned_seats)) AS returned FROM gold.fct_sales_daily WHERE ${where}`);
  const [refund] = await stage.clickhouse.rows(`SELECT toInt64(sum(refund_amount)) AS amount FROM gold.fct_refund_daily WHERE ${where}`);
  return { sales: Number(sales.amount), soldSeats: Number(sales.sold), returnedSeats: Number(sales.returned), refund: Number(refund.amount) };
}
