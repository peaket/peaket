# 작업 계획: LOCAL-CHECKS-2026-12-16 — 로컬 실행에서 드러난 SCR-011 미리보기 500과 마감 통합 시험의 빈 실시간 표를 고친다

- **묶음**: `LOCAL-CHECKS-2026-12-16`(F-07-9, F-04-5, F-04-6, LCH-170, OPS-230, A-T8). 등급 B(`Batch-Grade` 꼬리말 없음). 차례는 계획 → 시험 → 리뷰 → 구현이다(`docs/architecture.md` §8.6, ADR-0372).
- **바탕**: `origin/develop` `5ffcb33dc`, 작업 폴더 `D:/ticketpass/.claude/worktrees/integrate-wave4-2026-12-16`.
- **정본(자리만)**: `docs/features/transfer-refund.md` §11 R-T15·§2.2, `docs/design/d5-screen-blueprint.md` §5.11, `docs/features/analytics.md` §4.4, `docs/verification.md` A-T8, `data/tests_int/test_close_runner.py`, `services/close-runner/src/realtime-diff.ts`.
- **쉬운 말**: **미리보기**는 개발 서버에서 `?state=`로 화면 상태를 바로 보는 화면이다. **실시간 표**는 관제·마감이 쓰는 짧은 주기 집계 표이고, **마감**은 회차의 판매·정산 숫자를 판으로 굳히는 일이다. **판정 보류**는 원천 데이터가 서로 맞지 않을 때 지표의 합격·불합격 판정을 미루는 것이다.

## 실패 확인

구현 전 기준 트리(`5ffcb33dc`)에서 드러난 결함 둘이다.

1. **SCR-011 개발 미리보기가 500으로 끝난다**: `NODE_ENV=development`에서 `/booking/evt-lumen-1025/checkout?state=입력`을 열면 `CheckoutForm`(서버 컴포넌트)이 `'use client'` 모듈인 `entities/payment/browser.ts`의 `thirdPartyRows()`를 불러 `Attempted to call thirdPartyRows() from the server but thirdPartyRows is on the client`로 500이 난다. `docs/review/browser-check/F-07-9/mobile-recheck-2026-12-08.md` 시나리오 4-나가 이 까닭으로 '확인 못 함'이다.
2. **마감 실행기 통합 시험이 실시간 대조에서 전부 판정 보류가 된다**: F-04-5(`f91591e9d`)가 `runTask`에 실시간 대조(`realtimeRun`)를 더했지만 `data/tests_int/test_close_runner.py`는 `rt` 표·뷰를 세우지 않는다. 그래서 `realtimeRun`이 읽기 실패로 fail-closed를 돌려 `qualityFailed`가 `['sales_amount', 'sold_seats', 'admission_to_purchase_rate', 'stage_conversion']`이 되어, 정산서 1원 차이만 기대한 `['sales_amount']` 단언(`test_close_runner.py:149`)과 R3의 `[]` 단언이 깨진다. Docker가 없어 이 시험이 돌지 않던 동안 드러나지 않았다.

기준 트리에서 ①은 새로 더한 `checkout-seller-notice.test.mjs`의 `R-T15 미리보기` 단언이 실패하고(6개 중 5 통과·1 실패), ②는 고치기 전 `test_close_runner`가 1개 중 1 실패한다.

## 고칠 방향

1. `apps/web/src/_pages/checkout/ui/CheckoutForm.tsx` 맨 앞에 `'use client';`를 둔다. 이 파일은 이미 `CheckoutLive`(클라이언트)가 정적으로 싣고 `CheckoutPreview`(서버)가 마운트하는 본문이라, 미리보기에서만 클라이언트 경계가 생기고 운영 화면의 첫 JS 구성은 그대로다. 판매자 고지·7항목·취소 규정 계산은 그대로 둔다.
2. `apps/web/src/_pages/checkout/model/checkout-seller-notice.test.mjs`에 `R-T15 미리보기` 단언을 더해 `CheckoutForm.tsx`가 `'use client'`로 시작하는지 본다(다른 시험 이름은 바꾸지 않는다).
3. `data/tests_int/test_close_runner.py`의 `setUpClass`가 `data/clickhouse/rt/0001_rt_tables.sql`·`0002_rt_views.sql`을 `statements()`로 적용해 실제 `rt.v_cumulative`를 세운다. `sale()`가 넣는 판매 사건(SEAT SOLD·PAYMENT APPROVED)을 `rt.sale_event`에도 같은 시각·좌석·금액으로 넣고, 6월 14일 `S-3` 반환도 SEAT RETURNED로 넣는다. 거래(ORDER) 사건과 홀드는 넣지 않아 퍼널 값은 골드와 같이 0으로 둔다. 단언 값은 바꾸지 않는다.
4. 검증:
   - `node --test apps/web/src/_pages/checkout/model/checkout-seller-notice.test.mjs`(고치기 전 5/6, 고친 뒤 6/6).
   - 개발 서버 `PEAKET_NEXT_DIST=.next-dev`에서 SCR-011 미리보기 360×640·768×1024: HTTP 200, 판매자 고지·7항목 표시, 가로 넘침 0.
   - `data`에서 `PYTHONUTF8=1 .venv/Scripts/python.exe -m unittest tests_int.test_close_runner -v`(1/1), 함께 `test_metrics_rules`(6/6)·`test_report_views`(1/1)·`test_dbt_models`(2/2)·`test_demand_ratio`(1/1)·`test_analytics_access`(5/5).
   - `corepack pnpm --filter @peaket/web test`, `corepack pnpm --filter @peaket/close-runner test`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`, `python -X utf8 tools/doc-check/check_all.py`.
5. 이 묶음은 코드·시험 고침이고, 브라우저 확인 기록과 장부·진행 기록은 기록 커밋에서 함께 남긴다.

## 리뷰

- **일시**: 2026-12-16 13:57 KST, 세션 `local-checks-20261216-review`, 모델 `deepseek-v4.1-flash`.
- **판정**: 통과. 기준 트리 `5ffcb33dc`에서 `R-T15 미리보기`가 6개 중 1개 실패하고(CheckoutForm에 `'use client'` 없음), `test_close_runner`가 `rt` 표·뷰를 세우지 않아 `qualityFailed`에 네 코드가 모두 올라 1개 실패함을 확인했다. 고친 시험은 두 결함을 각각 재현한다.
- **확인한 것**: (1) `CheckoutForm.tsx`는 이미 `CheckoutLive`(클라이언트)가 정적으로 부르고 `CheckoutPreview`(서버)가 마운트하는 본문이라 `'use client'`를 더해도 운영 화면의 첫 JS 구성은 그대로이고, 서버 미리보기에서 JSX 조각을 넘기는 모양은 React 서버→클라이언트 경계에 맞다. (2) `test_close_runner`가 `data/clickhouse/rt/0001_rt_tables.sql`·`0002_rt_views.sql`을 `statements()`로 적용해 실제 `rt.v_cumulative`를 거치고, `sale()`의 SEAT SOLD·PAYMENT APPROVED와 6월 14일 SEAT RETURNED만 비춰 거래·홀드 퍼널 값은 골드와 같이 0으로 둔다. 단언 값(판매 좌석 3·판매 금액 400,000·L R3 0원 차이·M 1원 차이)은 바꾸지 않았고, F-04-5가 R3 요약에 붙인 `; 실시간 표와 골드가 같다`만 detail 단언에 맞췄다. (3) 시험 파일 밖의 변경은 없다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | local-checks-20261216-plan | deepseek-v4.1-flash | 2026-12-16T13:44+09:00 | 2026-12-16T13:46+09:00 |
| test | local-checks-20261216-test | deepseek-v4.1-flash | 2026-12-16T13:46+09:00 | 2026-12-16T13:55+09:00 |
| review | local-checks-20261216-review | deepseek-v4.1-flash | 2026-12-16T13:55+09:00 | 2026-12-16T13:58+09:00 |
| impl | local-checks-20261216-impl | deepseek-v4.1-flash | 2026-12-16T13:58+09:00 | 2026-12-16T14:00+09:00 |
