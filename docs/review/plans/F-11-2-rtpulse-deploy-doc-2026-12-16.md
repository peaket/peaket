# 작업 계획: F-11-2-rtpulse-deploy-doc-2026-12-16 — 정리 목록의 rt-pulse 배포 단위 줄을 닫는다

- **묶음**: `F-11-2-rtpulse-deploy-doc-2026-12-16`. 기능 코드가 아니라 문서만 고치는 문서 묶음이다(계획 → 작성(`Role: doc`) → 리뷰, `docs/architecture.md` §8.6, ADR-0270·0272). `Batch-Grade`·`Batch-Order`는 달지 않는다.
- **바탕**: 코드 묶음 `F-11-2-rtpulse-deploy-2026-12-16`이 `deploy/workloads/rt-pulse/values.yaml`과 시험 `RTDEP ①~③`을 더해 `docs/lanes/lane6-cleanup.md` 190행의 배포 단위 부재를 닫았다. 기록 담당 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`)는 건드리지 않는다.
- **정본**: `docs/streaming.md` §1·§3 2, `docs/observability.md` §5 '스트림 작업자 신호', `deploy/workloads/rt-pulse/values.yaml`, `deploy/workloads/test/rt-pulse.test.mjs`, 계획 `docs/review/plans/F-11-2-rtpulse-deploy-2026-12-16.md`.

## 바꿀 내용

`docs/lanes/lane6-cleanup.md` 190행의 `F-11-2-bot-sample-metrics 계획(중간, **켜기 전 조건**, T4 배포 전)` 줄을 `**닫힘**`으로 고치고, `deploy/workloads/rt-pulse/values.yaml`을 더한 것과 실제 배포·이미지·환경 값이 T4로 남는다는 것을 적는다. 같은 파일의 다른 줄과 다른 문서는 고치지 않는다.

## 리뷰

- **일시**: 2026-12-16 05:03 (세션 `rtpulse-deploy-doc-20261216-review`, 모델 `deepseek-v4.1-flash`).
- **본 것**: `docs/lanes/lane6-cleanup.md`의 바뀐 190행 하나와 이 계획 파일. `docs/streaming.md` §1·§3 2, `docs/observability.md` §5, `deploy/workloads/rt-pulse/values.yaml`, `deploy/workloads/test/rt-pulse.test.mjs`와 대조했다.
- **확인**: 190행은 원래 `켜기 전 조건`과 배포 단위 부재를 적던 줄이고, 이제 `닫힘`으로 바뀌어 실제로 더한 `deploy/workloads/rt-pulse/values.yaml`(작업자 모드·복제 1·프로브 끔·들어오는 연결 닫힘, 시작 명령 `node dist/main.js`)과 남은 T4 몫(실제 배포·이미지·환경 값)을 가리킨다. 다른 줄과 기록 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`)는 바뀌지 않았다. 문서 점검은 오류 0, 경고 23(기존)으로 통과했다.
- **지적**: 없다.
- **판정**: 통과. 문서 커밋을 고정한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | rtpulse-deploy-doc-20261216-plan | deepseek-v4.1-flash | 2026-12-16T04:58+09:00 | 2026-12-16T05:00+09:00 |
| doc | rtpulse-deploy-doc-20261216-doc | deepseek-v4.1-flash | 2026-12-16T05:01+09:00 | 2026-12-16T05:02+09:00 |
| review | rtpulse-deploy-doc-20261216-review | deepseek-v4.1-flash | 2026-12-16T05:03+09:00 | 2026-12-16T05:04+09:00 |
