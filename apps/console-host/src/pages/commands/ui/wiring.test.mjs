// 명령 화면 배선 시험(F-03-7 T27, FR-030, ASVS v5.0.0-14.2.1, 시험 먼저).
// 정본: docs/frontend.md §2.7·§4.1(주소에는 화면 상태만, 사유·토큰·해시는 본문·머리로), d5 §7.3(?state= 미리보기와 실제 화면의 가름),
// openapi POST /v1/ops/commands·POST /v1/ops/commands/{id}/post-review·GET …/post-review.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 연결 화면을 이루는 원본 전부(부품과 화면 훅. props만 그리는 connected/는 따로 읽는다) */
const connectedSource = () => pageSource(new URL('../', import.meta.url));

test('F-03-7 T27-1 실제 경로는 연결 화면을, ?state= 미리보기는 디자인 보드를 그린다', () => {
  const page = READ('./Page.tsx');
  assert.ok(page.includes("from './ConnectedPage'"), 'ConnectedPage를 가져온다');
  assert.match(page, /__PREVIEW__ && .*state.*\? <BoardPage \/> : <ConnectedPage \/>/s);
});

test('F-03-7 T27-2 연결 화면은 서버 세션·명령 원장·사후 검토·작성 판을 실제 함수로 잇는다', () => {
  const page = connectedSource();
  for (const name of ['useOpsSession()', 'createPostReviewActions', 'postReviewQuery(', 'PostReviewDialog', 'ComposePanel', 'actions.dryRun(draft)', 'submissionFor']) {
    assert.ok(page.includes(name), `${name}이 없다`);
  }
  const formActions = READ('../model/command-actions.ts');
  assert.ok(formActions.includes('createOpsCommand'), '접수 함수를 부르지 않는다');
  assert.ok(formActions.includes("'Idempotency-Key'"), '멱등 키를 싣지 않는다');
  const review = READ('../model/post-review-actions.ts') + READ('../model/post-review-query.ts');
  for (const name of ['getOpsCommandPostReview', 'createOpsCommandPostReview', 'createOpsCommandPostReviewConfirmation']) {
    assert.ok(review.includes(name), `${name}이 없다`);
  }
  assert.equal(review.includes("'Idempotency-Key'"), false, '사후 검토 계약에 없는 멱등 키를 붙인다');
  assert.equal(review.includes("'X-Reauth-Token'"), false, '사후 검토 계약에 없는 재인증을 붙인다');
});

test('F-03-7 T27-3 주소에는 회차·탭·미리보기 상태만 두고, 사유·검색어·계정·토큰·해시를 싣지 않는다', () => {
  const sources = { '연결 화면': connectedSource(), ...Object.fromEntries(['./Page.tsx', '../model/post-review-actions.ts'].map((rel) => [rel, READ(rel)])) };
  for (const [rel, src] of Object.entries(sources)) {
    for (const bad of ["set('reason'", "set('q'", "set('query'", "set('token'", "set('subject'", "set('sha'", 'X-Reauth-Token=']) {
      assert.equal(src.includes(bad), false, `${rel}에 ${bad}가 있다`);
    }
  }
  const page = connectedSource();
  assert.ok(page.includes("useSelectedEvent('commands')"), '회차는 화면들이 함께 쓰는 고른 회차(주소의 ?event=)에서 읽는다');
});

test('F-03-7 T27-4 화면 파일에는 dangerouslySetInnerHTML이 없고, 새 부품은 props로만 그린다', () => {
  assert.equal(connectedSource().includes('dangerouslySetInnerHTML'), false, '연결 화면');
  for (const rel of ['./connected/CommandFields.tsx', './connected/PostReviewDialog.tsx', './connected/CommandCard.tsx']) {
    assert.equal(READ(rel).includes('dangerouslySetInnerHTML'), false, rel);
  }
  const dialog = READ('./connected/PostReviewDialog.tsx');
  assert.equal(dialog.includes('fetch('), false, '부품이 직접 fetch를 부르지 않는다');
  const review = READ('../model/post-review-actions.ts');
  assert.ok(review.includes('ensureConsoleApi'), '관제 API 설정을 확인하지 않는다');
});
