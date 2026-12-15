# 작업 계획: ALERT-rules-test-doc-2026-12-16 — lane1-cleanup의 TR-01~TR-03 줄을 닫는다

- **묶음**: `ALERT-rules-test-doc-2026-12-16`. 코드·시험이 아니라 문서만 고치는 문서 묶음이다(계획 → 작성(`Role: doc`) → 리뷰, `docs/architecture.md` §8.6). `Batch-Kind`·`Batch-Grade`·`Batch-Order`는 달지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane18-alert-tests-2026-12-16`, 가지 `feature/lane18-alert-tests-2026-12-16`, 기준 `origin/develop` `858db705a`. 앞의 시험만 묶음 `ALERT-rules-test-2026-12-16`(계획 `d1f21c78f`·시험 `88457256e`·시험 리뷰 `1df48c0cb`, `roles-check` 통과)이 TR-01~TR-03 시험을 보강했다.
- **정본·근거**: `docs/lanes/lane1-cleanup.md` 419~421행, `docs/review/plans/ALERT-rules-test-2026-12-16.md`, `docs/observability.md` §5 'Outbox 릴레이·정리 신호', `docs/review/plans/F-01-11-outbox.md`.
- **손대지 않는 곳**: 코드·시험·경보 규칙, 다른 정리 줄, 기록 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`), 앞 묶음의 커밋.

## 닫을 줄

`docs/lanes/lane1-cleanup.md` 419~421행 TR-01~TR-03 원래 문구를 취소선으로 남기고 뒤에 **닫힘(2026-12-16, ALERT-rules-test-2026-12-16)**과 무엇을 어떻게 고정했는지 적는다. 다른 줄은 고치지 않는다.

## 리뷰

- **일시**: 2026-12-16 (세션 `lane18-alert-docreview-20261216`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 문서 커밋 `38c65dfcb`가 바꾼 `docs/lanes/lane1-cleanup.md` 419~421행과 이 계획 파일을 앞의 시험만 묶음 `ALERT-rules-test-2026-12-16`의 계획(`d1f21c78f`)·시험(`88457256e`)·시험 리뷰(`1df48c0cb`), `docs/review/plans/ALERT-rules-test-2026-12-16.md`, `docs/observability.md` §5 'Outbox 릴레이·정리 신호'와 대조했다.
- **확인**:
  - 419행 TR-01은 리더 없음 시험 둘에 `eval_time: 30s` 빈 기대를 더한 것과 `for: 0m` 사본에서 두 묶음이 실패한다는 사실을 적었고 시험 `88457256e`와 맞다.
  - 420행 TR-02는 파티션 경보 둘에 `eval_time: 0s` 발생 기대를 더한 것과 `for: 30s` 사본에서 파티션 시험이 실패한다는 사실을 적었고 시험 `88457256e`와 맞다.
  - 421행 TR-03은 새 `OPS-140 Outbox 경보 넷의 description은 정본 조건 문구와 RB-39 안내를 적는다` 시험, description의 조건 문구와 summary의 `3일`·`개` 단위, 여섯 변형 사본 모두 1건 실패(22개 중 21 통과)를 적었고 시험 `88457256e`와 맞다.
  - 원래 문구 셋은 취소선 안에 보존했고 다른 줄과 기록 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`)는 바꾸지 않았다. `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23 통과.
- **지적**: 없다.
- **판정**: 통과. 문서 커밋을 고정한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lane18-alert-docplan-20261216 | deepseek-v4.1-flash | 2026-12-16T06:13+09:00 | 2026-12-16T06:17+09:00 |
| doc | lane18-alert-doc-20261216 | deepseek-v4.1-flash | 2026-12-16T06:17+09:00 | 2026-12-16T06:20+09:00 |
| review | lane18-alert-docreview-20261216 | deepseek-v4.1-flash | 2026-12-16T06:20+09:00 | 2026-12-16T06:24+09:00 |
