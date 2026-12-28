// SCR-071 사건 작업대의 배선(LCH-310). 화면을 눌러 보는 시험(case-reads.test.mjs)으로 볼 수 없는 것만 원본의 글로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const page = pageSource(new URL('../', import.meta.url));

test('UI-01 SCR-071 운영 화면은 견본 값(entities/fraud-case의 fixtures)을 쓰지 않고, 견본은 __PREVIEW__의 ?state=에만 있다', () => {
  assert.doesNotMatch(page, /\b(?:CASES|CLUSTERS|EVENTS?|NOW|SNAPSHOT|EVIDENCE_BUNDLE|EXTERNAL_POSTS|REVEALED_IP|graphFor|membersFor|holdersFor|getCase|getCluster)\b/);
  const route = readFileSync(new URL('./Page.tsx', import.meta.url), 'utf8');
  assert.match(route, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
});

test('UI-03 IP 원문을 브라우저 저장소·주소·로그에 쓰지 않고, 사건을 옮기면 화면을 새로 연다', () => {
  assert.doesNotMatch(page, /sessionStorage|localStorage|indexedDB/i);
  assert.doesNotMatch(page, /console\.(log|info|warn|error)\(/);
  assert.match(page, /<CaseWorkspace key=\{caseId\}/);
});
