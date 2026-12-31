// 켜져 있는 로컬 서버(dev-stack)에 붙는 자리. 주소와 비밀은 서버 폴더의 .cache에서 읽어 메모리에만 두고 출력하지 않는다.
// 로컬 서버가 아니거나 원격 Docker면 멈춘다: 이 도구는 DB에 시험 자료를 쓴다.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clickhouseClient } from '../../dev-clickhouse.mjs';
import { isLocalDocker } from '../../settle-now.mjs';

const POSTGRES = 'peaket-dev-postgres';
const VALKEY = 'peaket-dev-valkey';
/** 화면과 게이트웨이 대역의 주소. dev-stack.mjs의 포트 표와 같다 */
export const URLS = Object.freeze({
  web: 'http://localhost:3000',
  staffWeb: 'http://staff.localhost:3000',
  partnerWeb: 'http://localhost:3001',
  console: 'http://localhost:3002',
  scannerWeb: 'http://localhost:3003',
  fanApi: 'http://localhost:4010',
  partnerApi: 'http://localhost:4012',
  scannerApi: 'http://localhost:4013',
  staffApi: 'http://localhost:4014',
});

const docker = (args, options = {}) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...options });

/** SQL 글 값. 글자·숫자·참거짓·null만 받는다 */
export function lit(value) {
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return `'${String(value).replaceAll("'", "''")}'`;
}

function psql(db, sql, { readOnly }) {
  const options = readOnly ? ['-e', 'PGOPTIONS=-c default_transaction_read_only=on'] : [];
  return docker(['exec', '-i', ...options, POSTGRES, 'psql', '-X', '-q', '-U', 'postgres', '-d', `peaket_demo_${db}`, '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: sql });
}

/**
 * @param {string} serverRoot dev-stack을 켠 폴더
 * @returns 주소, 비밀, DB·ClickHouse·결제사 흉내에 닿는 함수
 */
export function openStage(serverRoot) {
  const secretsFile = join(serverRoot, '.cache', 'peaket-tools', 'demo-secrets', 'secrets.json');
  if (!existsSync(secretsFile)) throw new Error(`로컬 서버의 비밀 파일이 없습니다: ${secretsFile}\n서버를 켠 폴더를 --server-root로 알려 주세요`);
  const endpoint = process.env.DOCKER_HOST || docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).trim();
  if (!isLocalDocker(endpoint)) throw new Error('이 PC의 Docker가 아니라서 멈춥니다. 로컬 개발 서버에서만 씁니다');

  const readEnv = (name) => {
    const env = JSON.parse(readFileSync(join(serverRoot, '.cache', 'peaket-dev', 'env', `${name}.json`), 'utf8'));
    if (env.PEAKET_ENV !== 'local') throw new Error(`로컬 서버의 설정이 아닙니다(${name}의 PEAKET_ENV가 local이 아님)`);
    return env;
  };
  const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
  const clickhouse = clickhouseClient({ url: `${readEnv('ops').PEAKET_RT_CLICKHOUSE_URL}/?mutations_sync=1`, password: secrets.clickhousePassword });

  return {
    serverRoot,
    secrets,
    /** 서비스 하나의 환경 값(이름은 .cache/peaket-dev/env의 파일 이름). 값을 출력하지 않는다 */
    env: readEnv,
    /** 내부 주소. 게이트웨이 대역이 없는 경로에만 쓴다 */
    serviceUrl: (name) => `http://127.0.0.1:${readEnv(name).PORT}`,
    /** 읽기 전용으로 SELECT 하나를 돌려 행을 돌려준다. db는 core·identity·purchase·payment·ticket·ops */
    rows: (db, select) => JSON.parse(psql(db, `select coalesce(json_agg(t), '[]') from (${select}) t;`, { readOnly: true })),
    /** 시험 회차의 행을 고친다. 고친 것은 부르는 쪽이 Results.adjusted로 남긴다 */
    write: (db, sql) => psql(db, sql, { readOnly: false }).trim(),
    valkey: (...args) => docker(['exec', VALKEY, 'valkey-cli', ...args]).trim(),
    clickhouse: {
      exec: clickhouse,
      rows: async (select) => (await clickhouse(`${select} FORMAT JSONEachRow`)).split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    },
  };
}
