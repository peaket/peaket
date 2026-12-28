// SCR-070의 배선(LCH-310). 화면을 눌러 보는 시험(investigation-reads.test.mjs)으로 볼 수 없는 것만 원본의 글로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const page = pageSource(new URL('../', import.meta.url));

test('UI-01 SCR-070 운영 화면은 견본 값(entities/fraud-case의 fixtures)을 쓰지 않고, 견본은 __PREVIEW__의 ?state=에만 있다', () => {
  assert.doesNotMatch(page, /\b(?:CASES|CLUSTERS|EVENTS?|NOW|SNAPSHOT|ROUND_SUMMARY|EXTERNAL_POSTS|getCase|getCluster)\b/);
  const route = readFileSync(new URL('./Page.tsx', import.meta.url), 'utf8');
  assert.match(route, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
});

test('FX-T19 ⑩ [ASVS v5.0.0-3.5.3] 게시물 주소를 누르는 링크로 만들지 않는다', () => {
  assert.doesNotMatch(page, /<a[^>]+href=\{?[^>]*url/i);
});

test('CIFIX ⑤ LCH-310 고른 캡처와 서버 사본은 비트맵으로 읽어 canvas에 그리고, 파일의 주소를 만들거나 img에 넣지 않는다(CodeQL js/xss-through-dom, CSP가 blob: 이미지를 막는다)', () => {
  assert.match(page, /createImageBitmap\(/);
  assert.doesNotMatch(page, /<img\b|new Image\(|\.src\s*=[^=]|createObjectURL\(/);
});
