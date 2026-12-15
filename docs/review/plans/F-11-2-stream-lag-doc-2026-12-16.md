# 작업 계획: F-11-2-stream-lag-doc-2026-12-16 — lane6-cleanup의 F-11-2 스트림 밀림 줄을 닫는다

- **묶음**: `F-11-2-stream-lag-doc-2026-12-16`(F-11-2). 문서만 고치는 문서 묶음이고 계획 → 작성(`Role: doc`) → 리뷰 차례다(`docs/architecture.md` §8.6).
- **바탕**: 코드 묶음 `F-11-2-stream-lag-2026-12-16`(계획 `a17981810`·시험 `922a7caf3`·시험 리뷰 `59d19faa1`·구현 `528f0bb53`) 뒤의 같은 작업 가지다.
- **정본·근거**: `docs/lanes/lane6-cleanup.md` 192행(F-11-2-bot-sample-metrics 계획의 낮음 항목), `docs/streaming.md` §2.7 '소비 밀림 고치기'(맡은 파티션마다 5초마다 높은 물표를 물어 `stream_consumer_lag_records`를 고친다), 계획 `docs/review/plans/F-11-2-stream-lag-2026-12-16.md`.
- **할 일**: `docs/lanes/lane6-cleanup.md` 192행을 **닫힘**으로 고치고, 이번 코드 묶음이 배정만 받고 레코드를 받지 못한 파티션도 5초 주기 밀림 지표 갱신에 넣도록 고쳤음을 한 줄로 적는다.
- **손대지 않는 곳**: 정본 문서, 제품 코드, 시험 파일, 기록 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`). R 번호는 기록 커밋 몫이라 이 doc 묶음에서 적지 않는다.

## 차례

1. **계획**(이 커밋): 이 파일을 쓴다.
2. **작성**(`Role: doc`): `docs/lanes/lane6-cleanup.md`의 해당 줄을 닫힘으로 고치고 담당 표에 doc 줄을 더한다.
3. **리뷰**(`Role: review`): 바뀐 줄을 정본·코드 묶음과 대조해 이 파일 '리뷰' 절에 판정을 적는다.

## 리뷰

- **일시**: 2026-12-16 04:45 (세션 `f112streamdoc-20261216-review`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 계획 커밋 `7b9f0e1ee`와 작성 커밋 `a52f4fb83`의 변경(`docs/lanes/lane6-cleanup.md` 192행과 계획 파일)을 정본 `docs/streaming.md` §2.7과 코드 묶음 구현 `528f0bb53`에 대조했다.
- **확인**: 해당 줄이 `**닫힘**`과 코드 묶음 이름 `F-11-2-stream-lag-2026-12-16`을 달고, 구현 내용(배정만 받고 레코드를 받지 못한 파티션도 5초 주기 `stream_consumer_lag_records` 갱신, 넘긴 파티션은 슬롯이 없어도 값 삭제)을 정확히 적는다. 기록 문서·정본·제품 코드·시험 파일은 바뀌지 않았고, R 번호는 기록 커밋 몫이라 적지 않았다.
- **지적**: 없다.
- **판정**: 통과.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f112streamdoc-20261216-plan | deepseek-v4.1-flash | 2026-12-16T04:43+09:00 | 2026-12-16T04:44+09:00 |
| doc | f112streamdoc-20261216-doc | deepseek-v4.1-flash | 2026-12-16T04:44+09:00 | 2026-12-16T04:45+09:00 |
| review | f112streamdoc-20261216-review | deepseek-v4.1-flash | 2026-12-16T04:45+09:00 | 2026-12-16T04:46+09:00 |
