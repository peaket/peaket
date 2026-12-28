// 로컬 ClickHouse 도구의 순수 부분 시험(dev-clickhouse.mjs). 컨테이너와 DB는 띄우지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { clickhouseRunArgs, fillPasswords } from './dev-clickhouse.mjs';

test('F-04-1 로컬 사용자 SQL의 비밀번호 자리를 모두 채우고 따옴표를 막는다', () => {
  const sql = "CREATE USER a IDENTIFIED BY '${PEAKET_ANALYTICS_AN_RT_READER_PASSWORD}'; CREATE USER b IDENTIFIED BY '${PEAKET_ANALYTICS_RT_WRITER_PASSWORD}'";
  assert.equal(fillPasswords(sql, "$&'x"), "CREATE USER a IDENTIFIED BY '$&\\'x'; CREATE USER b IDENTIFIED BY '$&\\'x'");
});

test('F-04-1 로컬 ClickHouse는 이 PC에만 열고 메모리 상한과 이름 붙은 볼륨을 둔다', () => {
  const args = clickhouseRunArgs({ port: 58123, password: 'p' });
  const valueOf = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(valueOf('-p'), '127.0.0.1:58123:8123');
  assert.equal(valueOf('--memory'), '1536m');
  assert.equal(valueOf('-v'), 'peaket-dev-clickhouse-data:/var/lib/clickhouse');
});
