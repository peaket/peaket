// F-09-2-demo-roles: 로컬 데모 DB 초기화 SQL이 역할 생성 권한(CREATEROLE)을 어느 로그인에 주는지 본다.
// 결함: 2026-12-11 데모 첫 실행이 demo-migrate-identity에서 roles.sql의 CREATE ROLE 42501로 멈췄다. DB 소유자 identity_app에
// CREATEROLE이 없었기 때문이다. 마이그레이션 DDL 사용자는 identity·ticket·purchase·payment의 앱 로그인 넷이고(cluster.mjs의
// demo-migrate-* 실행부), core·ops 마이그레이션은 슈퍼유저(postgres)가 하므로 그 앱 로그인에는 역할 생성 권한이 필요 없다.
// 정본: docs/review/plans/F-09-2-demo-roles.md §2·§5, docs/devops.md:623, docs/data.md §4의 7, docs/security/asvs/delivery.md:75.
// Docker·PostgreSQL 없이 순수 함수가 돌려주는 SQL 글자만 본다(정적 계약 시험). 실행(저장소 뿌리): node --test tools/local/demo-db-roles.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoCoreRolesSql, demoDatabaseInitSql } from './demo-objects.mjs';

const PASSWORD = 'f092d-demo-role-test-password';
/** DB 소유자이면서 마이그레이션 DDL 사용자인 앱 로그인 넷(계획 §2.2) */
const APP_OWNERS = ['identity_app', 'ticket_app', 'purchase_app', 'payment_app'];
/** ops 로그인 둘: 관제(ops_app)·파트너 회차 취소(ops_partner). 마이그레이션은 슈퍼유저가 하므로 역할 생성 권한이 없다 */
const OPS_LOGINS = ['ops_app_login', 'ops_partner_login'];
/** core 그룹 로그인 다섯(demoCoreRolesSql). 운영과 같은 앱 로그인이라 역할을 만들지 않는다 */
const CORE_LOGINS = ['core_app_login', 'core_partner_login', 'core_ops_login', 'core_search_login', 'core_notify_login'];
/** 앱 로그인이 소유한 논리 DB(단언 값은 계획 §2.2와 demo-objects.mjs의 데모 설계에서 왔다. 코드 상수를 가져오지 않는다) */
const APP_OWNER_DATABASES = {
  identity_app: 'peaket_demo_identity',
  ticket_app: 'peaket_demo_ticket',
  purchase_app: 'peaket_demo_purchase',
  payment_app: 'peaket_demo_payment',
};

const CREATE_USER = /^CREATE USER\s+(\S+)\s/;
/** 속성 이름이 홀로 선 토큰인지 본다. NOSUPERUSER·NOBYPASSRLS·NOCREATEROLE을 SUPERUSER·BYPASSRLS·CREATEROLE로 읽지 않는다 */
const attribute = (name) => new RegExp(`(?:^|\\s)${name}(?=[\\s;]|$)`);

/** SQL을 문장 후보 줄로 나눈다(초기화 SQL은 한 줄에 한 문장, core 역할 SQL은 세미콜론으로 나눈다) */
const lines = (sql) => sql.split('\n').map((line) => line.trim()).filter((line) => line !== '');
/** CREATE USER 문만 고른다 */
const createUsers = (sqlLines) => sqlLines.filter((line) => CREATE_USER.test(line));
/** 그 사용자의 CREATE USER 문(없으면 undefined) */
const statementOf = (sqlLines, user) => sqlLines.find((line) => line.match(CREATE_USER)?.[1] === user);
/** SQL 문들 가운데 그 속성을 홀로 가진 CREATE USER 문의 사용자 목록(정렬) */
const usersWith = (sqlLines, name) =>
  createUsers(sqlLines)
    .filter((line) => attribute(name).test(line))
    .map((line) => line.match(CREATE_USER)[1])
    .sort();
const sorted = (names) => [...names].sort();

test('F092D ① 데모 DB 초기화 SQL은 마이그레이션을 DB 소유자로 돌리는 identity·ticket·purchase·payment 로그인에만 CREATEROLE을 준다', () => {
  const init = lines(demoDatabaseInitSql(PASSWORD));
  for (const user of APP_OWNERS) {
    const stmt = statementOf(init, user);
    assert.ok(stmt, `데모 DB 초기화 SQL에 CREATE USER ${user} 문이 없다`);
    assert.match(stmt, attribute('CREATEROLE'), `DB 소유자 ${user}의 CREATE USER 문에 CREATEROLE이 없다(roles.sql의 CREATE ROLE이 42501로 거절된다)`);
    const db = APP_OWNER_DATABASES[user];
    assert.ok(
      init.includes(`CREATE DATABASE ${db} OWNER ${user};`),
      `CREATE DATABASE ${db} OWNER ${user}; 문이 없다(${user}가 ${db}의 주인이어야 마이그레이션 DDL을 그 로그인으로 돌린다)`,
    );
  }
  assert.deepEqual(usersWith(init, 'CREATEROLE'), sorted(APP_OWNERS), 'CREATEROLE을 받은 데모 앱 로그인은 identity·ticket·purchase·payment 넷뿐이어야 한다(ops 로그인은 슈퍼유저로 마이그레이션한다)');
});

test('F092D ② 데모 DB 초기화 SQL의 네 DB 소유자는 SUPERUSER·BYPASSRLS 없이 로그인·CREATEROLE만 갖고, ops 로그인과 core 그룹 로그인에는 역할 만들기·슈퍼유저·행 보안 우회 권한이 없다', () => {
  const init = lines(demoDatabaseInitSql(PASSWORD));
  for (const user of APP_OWNERS) {
    const stmt = statementOf(init, user);
    assert.ok(stmt, `데모 DB 초기화 SQL에 CREATE USER ${user} 문이 없다`);
    for (const name of ['SUPERUSER', 'BYPASSRLS']) {
      assert.doesNotMatch(stmt, attribute(name), `DB 소유자 ${user}의 CREATE USER 문에 ${name}이 있다(최소 권한)`);
    }
  }
  for (const user of OPS_LOGINS) {
    const stmt = statementOf(init, user);
    assert.ok(stmt, `데모 DB 초기화 SQL에 CREATE USER ${user} 문이 없다`);
    for (const name of ['CREATEROLE', 'SUPERUSER', 'BYPASSRLS']) {
      assert.doesNotMatch(stmt, attribute(name), `ops 로그인 ${user}의 CREATE USER 문에 ${name}이 있다(ops 마이그레이션은 슈퍼유저가 한다)`);
    }
  }
  const core = lines(demoCoreRolesSql(PASSWORD).replaceAll(';', '\n'));
  for (const user of CORE_LOGINS) {
    const stmt = statementOf(core, user);
    assert.ok(stmt, `demoCoreRolesSql에 CREATE USER ${user} 문이 없다`);
    for (const name of ['NOSUPERUSER', 'NOBYPASSRLS']) {
      assert.match(stmt, attribute(name), `core 그룹 로그인 ${user}의 CREATE USER 문에 ${name}이 없다(운영과 같은 앱 로그인)`);
    }
    for (const name of ['CREATEROLE', 'SUPERUSER', 'BYPASSRLS']) {
      assert.doesNotMatch(stmt, attribute(name), `core 그룹 로그인 ${user}의 CREATE USER 문에 ${name}이 있다(앱 로그인은 역할을 만들지 않는다)`);
    }
  }
});
