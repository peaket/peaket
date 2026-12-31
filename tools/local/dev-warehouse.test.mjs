// 로컬 분석 저장소 도구의 시험(dev-warehouse.mjs, ADR-0664). ClickHouse와 dbt는 띄우지 않는다.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { closeEnv, dbtBin, grantReaders, ingestEnv, keepClosing } from './dev-warehouse.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('F-04-6 로컬도 운영처럼 적재·수집·변환 계정을 나누고, 다시 켜도 가명 키가 같다', () => {
  const ingest = () => ingestEnv({ common: {}, kafka: 'k', clickhouse: 'c', password: 'p', adminPort: 1 });
  assert.equal(ingest().PEAKET_ANALYTICS_CLICKHOUSE_USER, 'bronze_writer');
  assert.equal(ingest().PEAKET_ANALYTICS_PSEUDONYM_KEY, ingest().PEAKET_ANALYTICS_PSEUDONYM_KEY);
  assert.equal(Buffer.from(ingest().PEAKET_ANALYTICS_PSEUDONYM_KEY, 'base64').length, 32);
  const close = closeEnv({ root: ROOT, dbt: 'dbt', clickhousePort: 1, password: 'p', intakeDir: 'i', outputDir: 'o' });
  assert.deepEqual([close.PEAKET_ANALYTICS_CLICKHOUSE_USER, close.PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER], ['an_transform', 'an_intake']);
});

test('F-04-6 dbt가 설치되지 않았으면 마감을 돌릴 수 없다고 알린다', () => {
  assert.equal(dbtBin(ROOT, { exists: () => false }), undefined);
  assert.match(dbtBin('/r', { platform: 'linux', exists: () => true }), /bin[\\/]dbt$/);
});

test('F-04-7 읽기 권한은 주석을 뺀 GRANT 문장만 보낸다', async () => {
  const sent = [];
  await grantReaders({ root: ROOT, exec: async (sql) => sent.push(sql) });
  assert.ok(sent.length > 0);
  // 분석 도우미 뷰는 권한과 함께 회차를 거르는 행 정책을 건다
  assert.ok(sent.every((sql) => sql.startsWith('GRANT SELECT ON ') || sql.startsWith('CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_')), sent.join('\n'));
});

test('F-04-6 마감은 앞 실행이 끝난 뒤에 다시 부르고, 권한은 처음 성공한 뒤 한 번만 주며, 같은 실패는 한 번만 적는다', async () => {
  const codes = [1, 1, 0, 0];
  const logs = [];
  let grants = 0;
  let running = 0;
  await new Promise((done) => {
    const stop = keepClosing({
      everyMs: 1,
      log: (message) => logs.push(message),
      afterFirstSuccess: async () => void (grants += 1),
      runClose: async () => {
        assert.equal(running, 0);
        running += 1;
        await new Promise((r) => setTimeout(r, 5));
        running -= 1;
        const code = codes.shift();
        if (codes.length === 0) {
          stop();
          setTimeout(done, 20);
        }
        return code;
      },
    });
  });
  assert.equal(grants, 1);
  assert.equal(logs.length, 1);
});
