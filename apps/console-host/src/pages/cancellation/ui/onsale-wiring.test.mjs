// R-T53 ⑬ SCR-047 온세일 미룸 배너 배선(F-07-15-defer, 계획 docs/review/plans/F-07-15-defer.md §3.3 C4).
// 정본: docs/design/d5-screen-blueprint.md §7.8 상태 표 '온세일 미룸' 행(warning 배너, 모든 관제 역할이 본다, 진행률·재개 조건·단추는 그대로).
// 원천 글 검사라 약하다(RV0715-12 교훈): 실제 그리기는 계획 §4 kind 브라우저 확인(K2)이 본다.
// 기준 트리에는 배너도 모델 함수 사용도 없어 실패한다.
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = pageSource(new URL('../', import.meta.url));

test('R-T53 ⑬ SCR047_ConnectedPage는 progress.onsaleDeferral이 있을 때만 경고 배너를 모델 문구로 그린다', () => {
  // JSX 조건식 `{progress.onsaleDeferral ? (` 또는 `{progress.onsaleDeferral && (` (progress?. 허용)
  const guard = /\{\s*([^{}?&]*\bprogress\??\.onsaleDeferral\b[^{}?&]*?)\s*(\?(?![?.])|&&)/.exec(page);
  assert.ok(guard, 'progress.onsaleDeferral을 조건으로 그리는 자리가 없다');
  // 역할로 감싸지 않는다(모든 관제 역할이 본다)
  assert.doesNotMatch(guard[1], /canWrite|canJudge|canApprove|\brole\b|commander|viewer/);

  // 조건 바로 뒤의 그리기가 경고 배너이고 문구는 모델(onsaleDeferralBanner)에서 온다
  const body = page.slice(guard.index, guard.index + 800);
  assert.match(body, /onsaleDeferralBanner\(/);
  assert.match(body, /className="banner banner-warning"/);
  assert.match(body, /role="status"/);
  // 제목과 다시 볼 시각 줄을 둘 다 그린다(모델이 준 값 그대로)
  assert.match(body, /\.title\s*\}|\{\s*title\s*\}/);
  assert.match(body, /\.detail\s*\}|\{\s*detail\s*\}/);

  // 모델 함수를 가져온다
  assert.match(page, /import\s*\{[^}]*\bonsaleDeferralBanner\b[^}]*\}\s*from\s*'\.\.\/model\/live(\.ts|\.js)?'/);

  // d5 문구를 TSX에 다시 적지 않는다(문구는 모델 한 곳)
  assert.doesNotMatch(page, /온세일 윈도우라/);
  assert.doesNotMatch(page, /에 다시 확인합니다/);

  // 화면 시계로 지났는지 따지지 않는다(서버가 준 값만 그린다, d5 §7.8 진행률 문단)
  assert.doesNotMatch(body, /Date\.now\(\)|new Date\(\)/);
});

test('R-T53 ⑬ SCR047_미룸 배너가 있어도 진행률·재개 조건 배지·일시정지·재개 단추는 그대로다', () => {
  // 기존 배선이 남아 있는지(미룸 때문에 단추를 끄거나 숨기지 않는다)
  assert.match(page, /<ProgressBlock progress=\{progress\}/);
  assert.match(page, /resumeBadgeOf\(/);
  assert.match(page, /createOpsEventCancellationPause/);
  assert.match(page, /createOpsEventCancellationResumption/);
  assert.doesNotMatch(page, /disabled=\{[^}]*onsaleDeferral/);
  // 배너는 한 자리에서만 그린다(한 번 보인다)
  assert.equal((page.match(/\{\s*[^{}?&]*\bprogress\??\.onsaleDeferral\b[^{}?&]*?\s*(\?(?![?.])|&&)/g) ?? []).length, 1);
});
