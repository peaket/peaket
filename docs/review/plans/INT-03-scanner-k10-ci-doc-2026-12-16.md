# 작업 계획: INT-03-scanner-k10-ci-doc-2026-12-16 — 갈래 6 정리 목록 INT-03 줄을 닫힘으로 적는다

- **묶음**: `INT-03-scanner-k10-ci-doc-2026-12-16`(갈래 6 정리 목록 INT-03 문서 고침). 문서 묶음이고 차례는 계획 → 작성(`Role: doc`) → 리뷰다. `Batch-Grade`·`Batch-Order`는 달지 않는다.
- **가지**: `feature/lane12-INT-03-2026-12-16`, 기준 `origin/develop` `2077e8be1`.
- **근거**: 코드 묶음 `INT-03-scanner-k10-ci-2026-12-16`(커밋 `20a81468a`·`4b26b3cfd`·`ad8509a5d`·`95568bfda`, `roles-check` 통과)의 계획 `docs/review/plans/INT-03-scanner-k10-ci-2026-12-16.md`와 `docs/lanes/lane6-cleanup.md:188`의 INT-03 줄.

## 바꿀 내용

- `docs/lanes/lane6-cleanup.md:188`의 INT-03 줄 끝에 닫힘 표시를 덧붙인다: `tools/web-checks` `test` 스크립트에 `scanner-k10/*.test.mjs`를 더해 51개 node 시험이 CI `visual` 잡의 기존 `pnpm test`로 돌고(합계 251개), 제품 빌드·웹서버 없이 도는 `scanner-t1` 3개를 같은 Playwright 컨테이너에서 `pnpm test` 뒤 `pnpm run scanner-t1`으로 돈다는 내용, `INT-03 ①~③`·`scanner-t1`·`tools/ci` 시험 통과 결과.
- 기록 문서(`docs/PROGRESS.md`, `docs/progress-archive.md`, `docs/review/consistency-review.md`, `docs/00-summary.md`)는 건드리지 않는다. 코드·시험·CI 파일도 바꾸지 않는다.

## 리뷰

- **판정: 문서 고침 고정.** `docs/lanes/lane6-cleanup.md:188`의 INT-03 원 줄은 그대로 두고 끝에 닫힘 표시만 덧붙였다. 닫힘 내용은 코드 묶음 `INT-03-scanner-k10-ci-2026-12-16`의 구현(`95568bfda`)과 검증 결과(`INT-03 ①~③` 3/3, tools/web-checks `pnpm test` 251/251, `scanner-t1` 3/3, `check-workflows` 27개, `tools/ci` 관련 115/116·1 건너뜀)와 맞다. 기록 문서 넷(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`)은 바뀌지 않았고 `python -X utf8 tools/doc-check/check_all.py`가 오류 0·경고 23으로 통과했다. 코드·시험·CI 파일은 바뀌지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | int03-scanner-k10-doc-20261216-plan | deepseek-v4.1-flash | 2026-12-16T04:37:00+09:00 | 2026-12-16T04:38:00+09:00 |
| doc | int03-scanner-k10-doc-20261216-doc | deepseek-v4.1-flash | 2026-12-16T04:38:00+09:00 | 2026-12-16T04:39:00+09:00 |
| review | int03-scanner-k10-doc-20261216-review | deepseek-v4.1-flash | 2026-12-16T04:39:00+09:00 | 2026-12-16T04:40:00+09:00 |
