// SCR-073 배선 시험(N-T37 ⑥): 실제 경로는 연결 화면, 디자인 보드는 ?state= 미리보기만, 라우터·메뉴·미리보기 목록에 등록된다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./Page.tsx');
const connected = read('./ConnectedPage.tsx');
const router = read('../../../app/router.tsx');
const nav = read('../../../shared/config/nav.ts');
const screens = read('../../../app/preview/screens.c.ts');
const preview = read('./PreviewBoard.tsx');

test('N-T37 ⑥ 미리보기 ?state=만 보드이고 실제 경로는 연결 화면을 쓴다', () => {
  assert.match(page, /__PREVIEW__ && sp\.get\('state'\) \? <PreviewBoard \/> : <ConnectedPage \/>/);
  assert.match(preview, /useBoardPage\('알림 템플릿 관리'/);
  assert.match(preview, /ListPanel/);
  assert.match(preview, /DetailPanel/);
});

test('N-T37 ⑥ 라우터는 목록·상세 두 경로를 같은 늦은 덩어리로 싣고 메뉴·미리보기 목록에 SCR-073을 더한다', () => {
  assert.match(router, /path: 'notifications\/templates'/);
  assert.match(router, /path: 'notifications\/templates\/:templateId'/);
  assert.match(router, /webpackChunkName: "scr-073"/);
  assert.match(nav, /'notification-templates': \{ label: '알림 템플릿', href: '\/notifications\/templates', icon: 'bell' \}/);
  for (const role of ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead']) {
    assert.match(nav, new RegExp(`${role}: \\[[^\\]]*'notification-templates'`), `${role} 메뉴`);
  }
  assert.match(screens, /id: 'SCR-073'/);
  assert.match(screens, /NOTIFICATION_STATES/);
});

test('N-T37 ⑥ 연결 화면은 계약의 8경로만 부르고, 재인증이 없는 계약이라 ReauthDialog를 쓰지 않는다', () => {
  for (const name of [
    'listOpsNotificationTemplates',
    'getOpsNotificationTemplate',
    'createOpsNotificationTemplate',
    'createOpsNotificationTemplateReview',
    'createOpsNotificationTemplateSubmission',
    'createOpsNotificationTemplateProviderRefresh',
    'createOpsNotificationTemplateActivation',
    'createOpsNotificationTemplateRetirement',
  ]) {
    assert.match(read('../model/template-queries.ts') + read('../model/actions.ts'), new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(connected, /useOpsSession\(\)/);
  assert.match(connected, /\.\.\.templatesQuery\(/);
  assert.match(connected, /\.\.\.templateQuery\(/);
  assert.match(connected, /await templateChanged\(client, templateId\)/);
  assert.match(connected, /useParams/);
  assert.match(connected, /navigate\(`\/notifications\/templates\/\$\{id\}`\)/);
  assert.match(connected, /useLayout/);
  assert.doesNotMatch(connected, /ReauthDialog/);
  assert.match(read('../model/actions.ts'), /'Idempotency-Key'/);
  assert.doesNotMatch(read('../model/actions.ts'), /createOpsNotificationTemplateProviderRefresh\([^)]*Idempotency-Key/);
});
