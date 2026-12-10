// SCR-027 파트너 리포트 두 경로의 게이트웨이 귀속 시험(FR-068·FR-074, docs/infra.md §4.1 '백엔드 대조').
// 계약이 fraud-report를 ops-svc로 못박았고(openapi getPartnerEventFraudReport 설명), 판매 요약도 gold를 읽는 ops-svc 처리기다.
// 원천(deploy/gateways/routes/gw-partner.yaml)과 생성물(deploy/gateways/gw-partner.routes.yaml)에서 두 경로가 ops-svc로만 가는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../../../../../deploy/gateways/routes/gw-partner.yaml', import.meta.url), 'utf8');
const generated = readFileSync(new URL('../../../../../../deploy/gateways/gw-partner.routes.yaml', import.meta.url), 'utf8');

/** 원천 규칙 블록( `    - matches:` 로 시작하는 덩어리) */
const blocks = source.split(/\n {4}- matches:/).slice(1);
const blockOf = (path) => blocks.filter((b) => b.includes(`value: ${path}`));

test('SCR-027 report·fraud-report 원천 규칙은 ops-svc로 가고 core-svc 묶음에 남지 않는다', () => {
  for (const path of ['/v1/partner/events/{eventId}/report', '/v1/partner/events/{eventId}/fraud-report']) {
    const found = blockOf(path);
    assert.equal(found.length, 1, `${path}를 맡는 원천 규칙이 하나가 아니다(${found.length})`);
    assert.match(found[0], /name: ops-svc/, `${path}가 ops-svc로 가지 않는다`);
    assert.doesNotMatch(found[0], /name: core-svc/, `${path}가 core-svc 묶음에 남아 있다`);
  }
  // core-svc 묶음에는 두 경로가 없다(다른 회차 경로는 그대로)
  const core = blocks.find((b) => /name: core-svc/.test(b) && b.includes('/v1/partner/events/{eventId}/attendees'));
  assert.ok(core, 'core-svc 회차 묶음을 찾지 못했다');
  for (const path of ['/v1/partner/events/{eventId}/report', '/v1/partner/events/{eventId}/fraud-report']) assert.equal(core.includes(`value: ${path}`), false, path);
});

test('SCR-027 생성 라우트에서도 두 경로는 ops-svc 백엔드 규칙에만 있다', () => {
  // 생성 파일은 원천 규칙 하나를 HTTPRoute의 규칙 하나로 옮긴다. 규칙 블록마다 백엔드를 본다
  const rules = generated.split(/\n {4}- matches:/).slice(1);
  for (const path of ['/v1/partner/events/[^/]+/report', '/v1/partner/events/[^/]+/fraud-report']) {
    const hit = rules.filter((r) => r.includes(path) && /method: GET/.test(r));
    assert.equal(hit.length, 1, `${path}를 담은 생성 규칙이 하나가 아니다(${hit.length})`);
    assert.match(hit[0], /name: ops-svc/, `${path} 생성 규칙이 ops-svc를 가리키지 않는다`);
    assert.doesNotMatch(hit[0], /name: core-svc/, `${path} 생성 규칙이 core-svc를 가리킨다`);
  }
});
