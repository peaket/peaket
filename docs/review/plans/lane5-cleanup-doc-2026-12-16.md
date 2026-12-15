# 작업 계획: lane5-cleanup-doc-2026-12-16 — lane5 정리 목록의 고친 줄을 닫는다

- **묶음**: `lane5-cleanup-doc-2026-12-16`(문서 묶음, 갈래 5 정리 목록 닫힘).
- **가지**: `feature/lane23-lane5-cleanup-2026-12-16`, 기준 `origin/develop` `858db705a`.
- **바탕**: 코드 묶음 `lane5-cleanup-2026-12-16`(계획 `108be2b1f`·시험 `71dccd0e5`·`107cc311c`·시험 리뷰 `a74f9a523`·`1a2b54645`·구현 `67d3e5981`). 코드 변경은 없고 `docs/lanes/lane5-cleanup.md`의 처리한 줄만 닫힘으로 고친다.
- **정본·근거**: `docs/lanes/lane5-cleanup.md`, `docs/review/plans/lane5-cleanup-2026-12-16.md`, `docs/review/plans/F-07-15.md`, `docs/review/plans/F-07-16-g1.md`.

## 닫을 줄

- **171 RV0715-15**: GAT-130-t1(`e266dbbac`, R-929)이 `failureRateBp`를 `round(failures × 10,000 ÷ calls)`로 고치고 시험 이름·499bp 경계·정본 `transfer-refund.md:270`을 맞췄다. 이번 묶음은 바꾸지 않고 확인만 했다.
- **172 RV0715-16**: `F-07-15.md` §5를 ops 재개 8(합계 13)으로 고치고 §6에 GAT-130-t1 뒤 수와 시점 차이를 적었다(계획 `108be2b1f`).
- **173 RV0715-17**: d5 §5.25에 `CONTENT_CHANGE` 배상 사유 문구를 더했고(계획 `108be2b1f`), 기존 payment 시험에 회수 1원 경계와 없는 미수금 404를 더했다(시험 `71dccd0e5`). `/account/i` 검사는 `45c86323c`에서 이미 정확한 키 비교로 고쳐졌다.
- **178 TR-12**: `kopis-report-unwired` 경고에 `missing`을 싣고 `kopis-assembly.test.ts`가 `kind`·`missing`을 단언한다(구현 `67d3e5981`, 시험 `71dccd0e5`).
- **179 TR-13**: payment·purchase DB 어댑터 범위 검사와 core `GrpcReconciledLedger`의 `PENDING` 닫힘을 단위 시험으로 더했다(시험 `71dccd0e5`). 실제 PostgreSQL 통합은 돌리지 않았다.
- **180 TR-14**: gRPC 처리기 시험 이름의 `R-T16 ⑬/⑮` 번호는 이미 있었고, payment 이름의 어긋난 문구와 purchase 유스케이스 호출 1회 단언을 정리했다(시험 `71dccd0e5`).
- **181 TR-15**: `F-07-16-g1.md` §6에 기준 트리 0·0·10건과 최종 10·8·11건(core 11=6+4+1)을 함께 적었다(계획 `108be2b1f`).
- **209 IR-02**: `services/ops-svc/src/modules/payouts/adapters/db/schema.ts` 머리말을 `F-06-3-s2b2 판 A`로 고쳤다(구현 `67d3e5981`).
- **210 IR-03**: `docs/runbooks/RB-24.md`에 0069 제약 검증 `23514` 때 `PAYOUT_BATCH` 행을 찾아 감사 기록과 견주고 두 사람이 고친 뒤 다시 돌린다는 한 줄을 더했다(구현 `67d3e5981`).
- **236 IR-01(payment `#finishSubmit`)**: `PARTIAL_FAILED`를 기대 상태에서 빼고 0행이면 다시 읽은 묶음을 주게 고쳤으며, 되돌리지 않는 시험을 더했다(구현 `67d3e5981`, 시험 `71dccd0e5`).
- **238 IR-04(ops)**: 포트원 실행 감사가 payment 답의 `portoneBulkPayoutId`(없으면 입력 trim)를 남기고 빈칸 입력 시험을 더했다(구현 `67d3e5981`, 시험 `71dccd0e5`).
- **239 IR-05**: 거절 본문의 할 일 문장을 단언하고 `http-ops-alerts.ts` 머리말에 `{묶음 ID}:{일괄 지급 ID}`를 적었다(구현 `67d3e5981`, 시험 `71dccd0e5`).
- **254 IR-04(시험)**: 정산건마다 새로 읽는 시계·빈 마감·`SCHEDULED` 1시간 알림·90일 경계·겹친 포트원 취소 금지·토스 CONFIRMED 실패 CS 건 시험을 더했다(시험 `71dccd0e5`).
- **255 IR-05(겹침 우선순위)**: 메모리·Drizzle `listPayoutOverlaps`가 알리지 않은 겹침을 먼저 주게 고치고 메모리 단위 시험을 더했다(구현 `67d3e5981`, 시험 `71dccd0e5`). Drizzle 질의는 실제 PostgreSQL에서 돌리지 않았다.
- **남김**: 253행 IR-03(포트원 '보내는 중' 닫기와 다시 실행 경합)은 포트원을 켜기 전 조건(DS-05)과 잠금 설계·DB 통합 확인이 필요해 열린 줄로 둔다. 241~249·251행도 로컬 고침이 아닌 켜기 전 조건이라 그대로 둔다.

## 리뷰

- **세션**: `lane23-lane5-docreview`(모델 `deepseek-v4.1-flash`), 2026-12-16 07:50 KST. 문서 커밋 `3a4f900d2`가 바꾼 `docs/lanes/lane5-cleanup.md` 닫힘 줄 14개와 코드 묶음 `lane5-cleanup-2026-12-16`의 계획 `108be2b1f`·시험 `71dccd0e5`·`107cc311c`·시험 리뷰 `a74f9a523`·`1a2b54645`·구현 `67d3e5981`을 대조했다. 코드·시험·기록 문서는 바꾸지 않았다.
- **확인**: 171·172·173행(RV0715-15~17)은 이미 고침(`e266dbbac`·`45c86323c`)과 계획·시험 커밋을 가리키고, 178~181행(TR-12~15)은 구현·시험·계획 커밋과 정확히 맞는다. 209·210행(IR-02·03)은 구현 `67d3e5981`, 236·238·239행(IR-01·IR-04·IR-05)은 구현·시험 커밋, 254·255행(254행 시험 넷·겹침 우선순위)은 시험·구현 커밋을 가리키며 실제 바뀐 파일·시험 이름과 맞다. 원래 문구는 `~~…~~` 안에 보존했고 기존 닫힘 줄과 꼴이 같다. 253행 IR-03과 241~249·251행 켜기 전 조건은 열린 줄로 그대로 남겼다.
- **판정**: **닫힘 문구 고정.** 고칠 지적이 없다. `docs/PROGRESS.md` 등 기록 문서는 건드리지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lane23-lane5-docplan | deepseek-v4.1-flash | 2026-12-16T07:40+09:00 | 2026-12-16T07:45+09:00 |
| doc | lane23-lane5-doc | deepseek-v4.1-flash | 2026-12-16T07:45+09:00 | 2026-12-16T07:50+09:00 |
| review | lane23-lane5-docreview | deepseek-v4.1-flash | 2026-12-16T07:50+09:00 | 2026-12-16T07:55+09:00 |
