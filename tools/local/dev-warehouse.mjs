// 호스트 개발 스택의 분석 저장소(ADR-0664). 운영과 같은 길로 확정 집계를 만든다: 적재기(analytics-ingest) → 마감 실행기(close-runner + dbt) → 리포트.
// - 회차 기준 자료는 core-svc 릴레이가 수집 폴더에 쓴다(PEAKET_ANALYTICS_INTAKE_DIR)
// - 운영의 10분 CronJob 자리를 여기서 1분마다 부른다. 앞 실행이 끝나야 다음을 부른다
// - dbt는 data/.venv에 따로 설치한다. 없으면 적재만 하고 마감은 돌리지 않는다
import { hkdfSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CLOSE_EVERY_MS = 60_000;
/** dbt를 설치하는 명령(data/README.md) */
export const DBT_INSTALL = 'cd data; uv sync --locked';

/** 가상 환경 안의 dbt 실행 파일. 없으면 undefined */
export function dbtBin(root, { platform = process.platform, exists = existsSync } = {}) {
  const path = platform === 'win32' ? join(root, 'data', '.venv', 'Scripts', 'dbt.exe') : join(root, 'data', '.venv', 'bin', 'dbt');
  return exists(path) ? path : undefined;
}

/** 적재기의 환경 값. 가명 키는 로컬 비밀에서 만들어 다시 켜도 같은 가명이 나온다 */
export function ingestEnv({ common, kafka, clickhouse, password, adminPort }) {
  return {
    ...common,
    OTEL_SERVICE_NAME: 'analytics-ingest',
    PEAKET_KAFKA_BROKERS: kafka,
    PEAKET_TELEMETRY_KAFKA_BROKERS: kafka,
    PEAKET_KAFKA_AUTH: 'plaintext',
    PEAKET_ANALYTICS_CLICKHOUSE_URL: clickhouse,
    PEAKET_ANALYTICS_CLICKHOUSE_USER: 'bronze_writer',
    PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD: password,
    PEAKET_ANALYTICS_CLICKHOUSE_TOPOLOGY: 'single',
    PEAKET_ANALYTICS_PSEUDONYM_KEY: Buffer.from(hkdfSync('sha256', password, '', 'analytics-pseudonym', 32)).toString('base64'),
    PEAKET_ADMIN_PORT: String(adminPort),
  };
}

/** 마감 실행기의 환경 값. 계정은 운영과 같이 나눈다(an_transform은 변환, an_intake는 수집) */
export function closeEnv({ root, dbt, clickhousePort, password, intakeDir, outputDir }) {
  return {
    PEAKET_ENV: 'local',
    PYTHONUTF8: '1',
    PEAKET_ANALYTICS_CLICKHOUSE_HOST: '127.0.0.1',
    PEAKET_ANALYTICS_CLICKHOUSE_PORT: String(clickhousePort),
    PEAKET_ANALYTICS_CLICKHOUSE_USER: 'an_transform',
    PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD: password,
    PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER: 'an_intake',
    PEAKET_CLOSE_INTAKE_CLICKHOUSE_PASSWORD: password,
    PEAKET_CLOSE_INTAKE_DIR: intakeDir,
    PEAKET_DBT_BIN: dbt,
    PEAKET_DBT_PROJECT_DIR: join(root, 'data'),
    // 산출물을 data/ 안에 두면 문서 점검이 읽는다
    DBT_TARGET_PATH: join(outputDir, 'target'),
    DBT_LOG_PATH: join(outputDir, 'logs'),
  };
}

/** 골드·실버 표의 읽기 권한. 표가 생긴 뒤에만 줄 수 있어 마감이 한 번 끝난 뒤에 준다 */
export async function grantReaders({ root, exec }) {
  for (const file of ['0002_reader_grants.sql', '0007_assistant_views.sql']) {
    const sql = readFileSync(join(root, 'data', 'clickhouse', 'analytics', file), 'utf8').replace(/^--.*$/gm, '');
    for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await exec(statement);
  }
}

/**
 * 마감을 되풀이한다. 멈추는 함수를 돌려준다.
 * @param {{ runClose: () => Promise<number>, afterFirstSuccess: () => Promise<void>, log: (message: string) => void, everyMs?: number }} o
 */
export function keepClosing({ runClose, afterFirstSuccess, log, everyMs = CLOSE_EVERY_MS }) {
  let stopped = false;
  let granted = false;
  let failing = false;
  let timer;
  const round = async () => {
    try {
      const code = await runClose();
      if (code !== 0) throw new Error(`끝 코드 ${code}`);
      if (!granted) await afterFirstSuccess();
      granted = true;
      failing = false;
    } catch (e) {
      // 같은 실패를 1분마다 되풀이해 적지 않는다
      if (!failing) log(`분석 마감이 실패했다(1분마다 다시 한다, 로그 close-runner.log): ${e instanceof Error ? e.message : String(e)}`);
      failing = true;
    }
    if (!stopped) timer = setTimeout(round, everyMs);
  };
  timer = setTimeout(round, everyMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
