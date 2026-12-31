# 완성 장부: forensic-replay

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/forensic-replay.md`, `docs/security/asvs/forensic-replay.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 176 | 8 | 3 | 0 | 0 | 3 | 0 | 22 | 8 | 220 |
| 합계 | 176 | 8 | 3 | 0 | 0 | 3 | 0 | 22 | 8 | 220 |

## docs/features/forensic-replay.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| FX-T1 | — | 시험 시드의 재현성(기술 검토 중간-092) | 같은 시드·인자로 만든 조사 갈래 시험 시드(§5.5)의 행이 바이트까지 같고, 다른 시드면 다르다. 생성기에서 금지… | 자동 시험 | B | 시험: tools/local/inv-seed/cdf.test.mjs, tools/local/inv-seed/prng.test.mjs 외 2곳 |
| FX-T2 | — | 리플레이 파일 검증 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T3 | — | 좌석 상태 재구성 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T4 | — | 교차 필터 정확성 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T5 | — | 리플레이 성능 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 측정 | B | F-04-18 · 리플레이 화면 §7.1 성능(필터 p95 50ms·프레임 p95 20ms·INP·힙·첫 JS/Worker 번들)은 기준 기기 측정이 필요하다. 2026-11-27 동결 로컬 시험은 판정… |
| FX-T6 | — | 복사 방식의 성능 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 측정 | B | 구간 측정 · 합성 온세일 부하가 필요하다 |
| FX-T7 | — | 그래픽 대체 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T8 | — | 리플레이 접근성 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T9 | — | 리플레이 후보 패널 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T10 | — | 연구 내보내기 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T11 | — | 후보 묶음(ADR-0171) | 시험 시드(§5.5)에서 1인 한도 4장인 회차의 결제 수단 연결값 하나를 쓴 계정 9개(27장)가 한 묶음으로 나오고 '구매 27 / 한도 4', 공유… | 자동 시험 | B | 시험: services/inv-forensics/test-int/inv-forensics.int.test.ts, services/inv-forensics/test/clickhouse.test.ts 외 1곳 |
| FX-T12 | — | 사건과 사후 조치(ADR-0171·0173) | 전이 표(§6.7.4)의 C1~C17을 하나씩 돈다. 표에 없는 전이(소명 요청 없이 조치 요청, 소명 기한 전 조치 요청, 열린 승인 업무가 있는데 또 조치… | 자동 시험 | B | 시험: services/ops-svc/test-int/fraud-action.int.test.ts, services/ops-svc/test-int/fraud-case-paging.int.test.ts 외 13곳 |
| FX-T13 | — | 증거 묶음(ADR-0171) | 파일마다의 SHA-256과 목록 파일의 SHA-256(`manifest_sha256`)을 다시 계산해도 같다. 파일 한 바이트나 관리 연속성 기록 한 행을… | 자동 시험 | B | 시험: deploy/workloads/test/evidence-store.test.mjs, services/ops-svc/test-int/evidence-object-store.int.test.ts 외 8곳 |
| FX-T14 | — | 기록 고정과 해시(ADR-0171) | 적재 진행이 T+65분을 넘으면 고정하고, 넘지 않으면 30분 [가정]까지 기다린 뒤 '늦은 적재'로 고정하며 늦은 행은 다음 판에 들어간다. 판 해시가 직전… | 자동 시험 | B | 시험: services/inv-forensics/test-int/inv-forensics.int.test.ts, services/inv-forensics/test/canonical.test.ts 외 4곳 |
| FX-T15 | — | 양도 잠금과 받은 사람(ADR-0171·0173) | 소명 요청을 보내면 대상 계정이 결제한 그 회차 표 전부에 잠금이 걸리고(보유자가 바뀐 표 포함), 잠금 뒤에 그 계정이 새로 산 표도 발권할 때 잠기며, 양도… | 자동 시험 | B | 시험: services/ops-svc/test-int/investigation-store.int.test.ts, services/ops-svc/test/fraud-action-http.test.ts 외 6곳 |
| FX-T16 | — | 조사 화면 권한(ADR-0171) | 지정 없는 commander·`cs_lead`와 operator·viewer·`cs_agent`는 조사 경로 전부가 403… | 자동 시험 | B | 시험: services/ops-svc/test-int/investigation-store.int.test.ts, services/ops-svc/test/access-review-policy.test.ts 외 2곳 |
| FX-T17 | — | 웨어하우스와 조사 저장소의 분리(ADR-0171) | 분석 적재 결과에 `journeyId`·`deviceRef`·`contactRef`·`paymentMethodRef`·`cardBin`이 없다. 분석 쪽… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-summary.test.ts |
| FX-T18 | — | 취소 마감과 재판매(ADR-0171) | 취소 마감 시각이 공연 시작 − 26시간 [가정]으로 보인다. 마감 전에 승인·실행된 취소는 좌석이 정가 재판매로 돌아간다. 마감 전에 낸 표 취소 요청이… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-action-http.test.ts, services/ops-svc/test/investigation-domain.test.ts 외 1곳 |
| FX-T19 | — | 외부 게시물 등록(ADR-0171) | `http`·`https`가 아닌 주소는 422이고, 등록 중에 서버가 그 주소로 연결을 열지 않는다(시험의 나가는 연결 기록이 0). 캡처는 확장자와 매직… | 자동 시험 | B | 시험: apps/console-host/src/pages/investigations/model/investigations.test.mjs… |
| FX-T20 | — | 내보내기 양식과 대량 조회(ADR-0171) | `AUTHORITY`는 자료 요청 번호가 없으면 422 `data-request-required`, 요청이 승인 상태가 아니거나 다른 회차면 409이고, 결과… | 자동 시험 | B | 시험: apps/console-host/src/pages/investigation-case/model/investigation-case.test.mjs… |
| FX-T21 | — | 조사 원천 리플레이 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| FX-T22 | — | 조사 갈래 용량(ADR-0171) | 시험 시드 1/10 규모(요청 신호 100만 행)에서 기록 고정·후보 만들기·단계 시각표·증거 묶음 만들기 시간을 재고 §7.2의 목표로 외삽해 장부에… | 측정 | B | F-04-19 · 2026-12-10 T2 1/10 측정(실측(PC), ClickHouse 24.12.6.70·PostgreSQL 18.7, runId… |
| FX-T23 | — | 이의 인정과 되돌림(ADR-0171) | 이의는 계정마다 결과를 알린 날부터 30일 [가정] 안이면 공연이 끝난 뒤에도 받고, 지나면 '기한 경과'로 닫힌다. 결정되지 않은 이의가 하나라도 있으면… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-action-http.test.ts, services/ops-svc/test/fraud-evidence-domain.test.ts 외 1곳 |
| FX-T24 | — | 행동 요약은 계정을 잇지 않는다(ADR-0173 결정 5, 추천 적용… | 시험 시드(§5.5)에서 행동 요약이 비슷하고 약한 연결이 한 종류뿐인 계정 둘(같은 결제 수단 연결값을 둘이 씀)은 묶이지 않는다. 행동 요약만 비슷한 계정… | 자동 시험 | B | 시험: services/inv-forensics/test/behavior-unlinked.test.ts |
| FX-T25 | ① | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ① 시험 시드의 사건을 열면 계정마다 다섯 단계의 시각이 시드의 값과 같고, 단계 기록이 없는 칸은 비어 있다. | 자동 시험 | B | 시험: services/ops-svc/test-int/step-times-clickhouse.int.test.ts, services/ops-svc/test/step-times.test.ts 외 1곳 |
| FX-T25 | ② | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ② 정상 범위의 백분위 셋이 여정 전부를 정렬해 센 기준 구현과 같고, 여정이 100개 미만인 단계는 값이 없다. | 자동 시험 | B | 시험: services/inv-forensics/test/step-baseline.test.ts, services/ops-svc/test-int/rule-trial-store.int.test.ts |
| FX-T25 | ③ | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ③ 같은 단계를 200ms 안에 밟은 계정 다섯에 <같은 때 5>가 붙고, 201ms 떨어진 계정에는 붙지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/step-times.test.ts |
| FX-T25 | ④ | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ④ 1 백분위보다 짧은 단계에만 <빠름>이 붙는다. | 자동 시험 | B | 시험: services/ops-svc/test/step-times.test.ts |
| FX-T25 | ⑤ | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ⑤ 여정이 셋인 계정은 판매까지 간 가장 이른 여정이 줄에 나온다. | 자동 시험 | B | 시험: services/ops-svc/test/step-times.test.ts |
| FX-T25 | ⑥ | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ⑥ 시각표 응답에 행동 요약이 없고, 펼치기는 한 계정의 것만 주며 사건 밖 계정은 404다. 펼치기가 접속기록에 남는다. | 자동 시험 | B | 시험: apps/console-host/src/pages/investigation-case/ui/case-reads.test.mjs… |
| FX-T25 | ⑦ | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ⑦ 지정이 없으면 403, 보존이 지난 회차는 410이다. | 자동 시험 | B | 시험: apps/console-host/src/pages/investigation-case/ui/case-reads.test.mjs, services/ops-svc/test/step-times.test.ts |
| FX-T25 | ⑧ | 계정별 단계 시각표(ADR-0666, 추천 적용 2026-12-30) | ⑧ 그림과 표의 내용이 같고 표시가 글자로도 나오며 키보드로 펼친다. 연결: FR-071 | 자동 시험 | B | 시험: apps/console-host/src/pages/investigation-case/ui/case-reads.test.mjs |
| FX-T26 | ① | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ① 바꾼 값 없이 지금 값 그대로면 새로 걸린 수와 빠진 수가 0이다(접수는 422라 계산 함수로 확인한다). | 자동 시험 | B | 시험: services/inv-forensics/test/rule-trial.test.ts, services/ops-svc/test/rule-trials.test.ts |
| FX-T26 | ② | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ② 결제 수단 공유 계정 수를 3에서 10으로 올리면 시드의 9개 계정 묶음이 빠지고, 그 묶음의 사건이 조치로 끝났으면 '놓침'으로 센다. | 자동 시험 | B | 시험: services/inv-forensics/test/rule-trial.test.ts, services/ops-svc/test/rule-trials.test.ts |
| FX-T26 | ③ | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ③ 같은 판과 같은 값이면 결과가 같다. | 자동 시험 | B | 시험: services/inv-forensics/test/rule-trial.test.ts |
| FX-T26 | ④ | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ④ 결과 수의 응답·`fraud_rule_trial` 행·로그에 계정 ID·묶음 ID·기기와 결제 수단 값이 없다. 걸린 목록 응답에는 계정이 있고… | 자동 시험 | B | 시험: services/ops-svc/test/rule-trials.test.ts |
| FX-T26 | ⑤ | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ⑤ 돌리기 전후로 저장된 후보 묶음, 사건, 팬 계정·티켓이 바뀌지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/rule-trials.test.ts |
| FX-T26 | ⑥ | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ⑥ 범위 밖 값은 422, 꺼진 환경은 403 `fraud-rule-trial-disabled`, 도는 중이면 409, 원천이 만료됐으면 410이고, 만료된… | 자동 시험 | B | 시험: apps/console-host/src/pages/investigations/ui/rule-trials.test.mjs, services/inv-forensics/test/rule-trial.test.ts… |
| FX-T26 | ⑦ | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ⑦ 지정이 없으면 403이고 감사 기록에 남는다. | 자동 시험 | B | 시험: services/ops-svc/test/rule-trials.test.ts |
| FX-T26 | ⑧ | 규칙 돌려 보기(ADR-0666, 추천 적용 2026-12-30) | ⑧ 지금 규칙의 결과가 저장된 결과 지문과 다르면 실패로 끝난다. 연결: FR-071, FR-068 | 자동 시험 | B | 시험: services/ops-svc/test/rule-trials.test.ts |
| FX-T27 | ① | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ① 공연일 + 30일이 되면 원래 IP·JA4·끝단 봇 라벨·행동 요약이 어느 표에도 없고 단계·연결은 남는다. | 자동 시험 | B | 시험: services/inv-forensics/test/snapshot.test.ts, services/inv-ingest/test-int/reduce.int.test.ts 외 5곳 |
| FX-T27 | ② | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ② 줄이기 전과 뒤에 지금 규칙으로 계산한 결과 지문이 같다. | 자동 시험 | B | 시험: services/inv-forensics/test/clickhouse.test.ts, services/inv-ingest/test-int/reduce.int.test.ts |
| FX-T27 | ③ | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ③ 같은 IP는 한 회차 안에서 같은 값이고 다른 회차에서는 다른 값이다. | 자동 시험 | B | 시험: services/inv-ingest/test-int/reduce.int.test.ts, services/inv-ingest/test/reduce.test.ts |
| FX-T27 | ④ | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ④ 키가 질의 기록·로그·DB에 없다. | 자동 시험 | B | 시험: services/inv-ingest/test/reduce.test.ts |
| FX-T27 | ⑤ | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ⑤ 넣는 중, 해시를 남긴 뒤, 파티션 하나만 지운 뒤에 작업을 죽이고 다시 돌려도 끝 상태가 같고 원래 기록이 먼저 사라지지 않는다. | 자동 시험 | B | 시험: services/inv-ingest/test/reduce.test.ts, services/ops-svc/test-int/rule-trial-store.int.test.ts |
| FX-T27 | ⑥ | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ⑥ 원래 해시가 다르면 줄이지 않고 SEV2가 난다. | 자동 시험 | B | 시험: services/inv-forensics/test/snapshot.test.ts, services/inv-ingest/test-int/reduce.int.test.ts 외 4곳 |
| FX-T27 | ⑦ | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ⑦ + 1년이 되면 네 표와 줄인 표에 그 회차가 없다. | 자동 시험 | B | 시험: services/inv-ingest/test-int/reduce.int.test.ts, services/inv-ingest/test/purge-job.test.ts 외 1곳 |
| FX-T27 | ⑧ | 조사 기록 줄이기와 1년 보존(ADR-0668, 추천 적용… | ⑧ 켜지 않은 환경은 30일에 모두 지운다. 연결: FR-071·FR-072 | 자동 시험 | B | 시험: services/inv-ingest/test/purge.test.ts, services/ops-svc/test/investigation-retention.test.ts |
| FX-T28 | ① | 걸린 목록의 확인과 사건 만들기(ADR-0668, 추천 적용… | ① 새로 걸린 묶음과 빠진 묶음이 두 계산의 차이와 같다. | 자동 시험 | B | 시험: services/ops-svc/test/rule-trials.test.ts |
| FX-T28 | ② | 걸린 목록의 확인과 사건 만들기(ADR-0668, 추천 적용… | ② 확인 결과를 골라도 팬 계정·티켓·사건·저장된 후보가 바뀌지 않고, 시험의 수에만 더해진다. | 자동 시험 | B | 시험: apps/console-host/src/pages/investigations/ui/rule-trials.test.mjs, services/ops-svc/test-int/rule-trial-store.int.t… |
| FX-T28 | ③ | 걸린 목록의 확인과 사건 만들기(ADR-0668, 추천 적용… | ③ [사건 만들기]로 만든 사건과 승인자의 요약에 시험 번호와 출처 문구가 있고, 소명 없이 조치를 요청하면 409다. | 자동 시험 | B | 시험: apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs… |
| FX-T28 | ④ | 걸린 목록의 확인과 사건 만들기(ADR-0668, 추천 적용… | ④ 지정 없는 사람은 403, 없는 시험 번호와 줄 번호는 404다. | 자동 시험 | B | 시험: services/ops-svc/test/rule-trials.test.ts |
| FX-T28 | ⑤ | 걸린 목록의 확인과 사건 만들기(ADR-0668, 추천 적용… | ⑤ 90일 [가정]이 지나면 목록은 410이고 결과 수는 남는다. 연결: FR-071·FR-073 | 자동 시험 | B | 시험: services/ops-svc/test-int/fraud-retention.int.test.ts, services/ops-svc/test/rule-trials.test.ts |

## docs/security/asvs/forensic-replay.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-1.1.1 | — | L2 | 입력은 그 형식으로 인코딩된 데이터가 기대될 때만 정규 형식으로 한 번만 디코딩(이스케이프 해제 포함)하고, 검증·정화 같은 다음 처리보다 먼저 한다. | 자동 시험 | B | 시험: services/ops-svc/test/post-review.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.1.2 | — | L2 | 출력 인코딩·이스케이프는 그 값을 쓰는 해석기 바로 앞의 마지막 단계에서 하거나 해석기가 직접 한다. | ID만 | B | 다른 곳 시험: apps/partner/src/widgets/seatmap-editor/model/golden.test.mjs, services/core-svc/test/notify-asvs.test.ts 외 6곳… |
| v5.0.0-1.2.1 | — | L1 | HTTP 응답·HTML·XML 출력은 문맥(HTML 요소·속성·주석, CSS, HTTP 헤더)에 맞게 인코딩해 메시지·문서 구조가 바뀌지 않게 한다. | 자동 시험 | B | 시험: apps/console-host/src/pages/audit/ui/audit-ui.test.mjs, apps/console-host/src/pages/commands/ui/connected/apply-stat… |
| v5.0.0-1.2.2 | — | L1 | URL을 동적으로 만들 때 신뢰하지 않는 값을 문맥에 맞게 인코딩하고 안전한 프로토콜만 허용한다(`javascript:`·`data:` 금지). | 자동 시험 | B | 시험: apps/console-host/src/pages/investigations/model/investigations.test.mjs… |
| v5.0.0-1.2.3 | — | L1 | JavaScript·JSON을 동적으로 만들 때 인코딩·이스케이프해 구조가 바뀌지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/ops-live.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.2.4 | — | L1 | 데이터 조회·DB 쿼리는 파라미터 쿼리, ORM 등으로 SQL 등 DB 주입을 막는다(저장 프로시저 포함). | 자동 시험 | B | 시험: services/ops-svc/test/ops-cases-http.test.ts, services/ops-svc/test/report-adapters.test.ts |
| v5.0.0-1.2.5 | — | L1 | OS 명령 주입을 막고 OS 호출은 파라미터화하거나 명령줄 인코딩을 쓴다. | 해당 없음 | B | 해당 없음: OS 명령을 부르지 않는다. 수집본 이미지 다시 쓰기는 라이브러리 호출이다 |
| v5.0.0-1.2.6 | — | L2 | LDAP 주입을 막는다. | 해당 없음 | B | 해당 없음: LDAP을 쓰지 않는다 |
| v5.0.0-1.2.7 | — | L2 | XPath 주입을 쿼리 파라미터화·사전 컴파일로 막는다. | 해당 없음 | B | 해당 없음: XPath를 쓰지 않는다 |
| v5.0.0-1.2.8 | — | L2 | LaTeX 처리기를 안전하게 설정하고(`--shell-escape` 금지) 명령 허용 목록을 쓴다. | 해당 없음 | B | 해당 없음: LaTeX를 처리하지 않는다 |
| v5.0.0-1.2.9 | — | L2 | 정규식의 특수 문자를 이스케이프해 메타 문자로 해석되지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.1 | — | L1 | WYSIWYG 편집기 등에서 오는 신뢰하지 않는 HTML 입력은 모두 잘 알려진 안전한 HTML 정화 라이브러리나 프레임워크 기능으로 정화한다. | 해당 없음 | B | 해당 없음: HTML 입력을 받지 않는다. 사유·메모·판단 이유는 평문으로 받아 글자로만 그린다 |
| v5.0.0-1.3.2 | — | L1 | `eval()` 같은 동적 코드 실행을 피하고, 불가피하면 사용자 입력을 실행 전에 정화한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.3 | — | L2 | 위험할 수 있는 문맥에 넘기는 데이터는 그 문맥에 안전한 문자만 허용하고 너무 긴 입력을 자르는 등 미리 정화한다. | 자동 시험 | B | 시험: services/ops-svc/test/compliance-notices.http.test.ts, services/ops-svc/test/decision-record-http.test.ts 외 1곳 |
| v5.0.0-1.3.4 | — | L2 | 사용자가 준 SVG는 애플리케이션에 안전한 태그·속성만 담도록 검증하거나 정화한다(`script`·`foreignObject` 제외). | 해당 없음 | B | 해당 없음: SVG를 받지 않는다. 수집본은 PNG·JPEG·PDF만 받고, 좌석 배치는 생성기의 열 배열이다 |
| v5.0.0-1.3.5 | — | L2 | 사용자가 넣은 Markdown·CSS·XSL·BBCode 같은 스크립트·표현식 템플릿 내용을 정화하거나 끈다. | 해당 없음 | B | 해당 없음: Markdown·CSS 같은 템플릿 입력을 받지 않는다 |
| v5.0.0-1.3.6 | — | L2 | 다른 서비스를 부르는 데 쓰기 전에 신뢰하지 않는 값을 프로토콜·도메인·경로·포트 허용 목록과 대조하고 위험할 수 있는 문자를 정화해 SSRF를 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/f021-control-dispatch.test.ts, services/ops-svc/test/f025-preview-dry-run.test.ts 외 2곳 |
| v5.0.0-1.3.7 | — | L2 | 신뢰하지 않는 입력으로 템플릿을 만들지 않아 템플릿 주입을 막고, 불가피하면 템플릿에 넣는 신뢰하지 않는 입력을 정화하거나 엄격히 검증한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.8 | — | L2 | JNDI 조회에 넣기 전에 입력을 정화하고 JNDI를 안전하게 설정한다. | 해당 없음 | B | 해당 없음: JNDI를 쓰지 않는다 |
| v5.0.0-1.3.9 | — | L2 | memcache로 보내기 전에 내용을 정화한다. | 해당 없음 | B | 해당 없음: memcache를 쓰지 않는다 |
| v5.0.0-1.3.10 | — | L2 | 예상과 다르거나 악의적으로 해석될 수 있는 형식 문자열은 처리 전에 정화한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.11 | — | L2 | 메일 시스템에 넘기기 전에 사용자 입력을 정화해 SMTP·IMAP 주입을 막는다. | 해당 없음 | B | 해당 없음: 이 기능은 메일 시스템에 직접 넘기지 않는다. 소명 요청·결과 알림은 notify 모듈이 정해진 문안으로 보내고, 조사관이 쓴 글은 싣지 않는다 |
| v5.0.0-1.4.1 | — | L2 | 메모리 안전한 문자열·메모리 복사·포인터 연산으로 스택·버퍼·힙 오버플로를 찾아내거나 막는다. | 해당 없음 | B | 해당 없음: 메모리를 직접 다루는 코드가 없다(리플레이 앱을 없앴다, ADR-0666) |
| v5.0.0-1.4.2 | — | L2 | 부호·범위·입력 검증으로 정수 오버플로를 막는다. | ID만 | B | 다른 곳 시험: data/tests_int/test_close_coverage.py, services/admission-ctrl/test-int/f021-leader-control.int.test.ts 외 9곳… |
| v5.0.0-1.4.3 | — | L2 | 할당한 메모리와 자원을 해제하고 해제된 참조를 지워 use-after-free를 막는다. | 해당 없음 | B | 해당 없음: 직접 놓아주는 자원이 없다(리플레이 앱을 없앴다, ADR-0666) |
| v5.0.0-1.5.1 | — | L1 | XML 파서를 제한적으로 설정하고 외부 엔터티 해석 같은 위험 기능을 꺼 XXE를 막는다. | 해당 없음 | B | 해당 없음: XML을 다루지 않는다 |
| v5.0.0-1.5.2 | — | L2 | 신뢰하지 않는 데이터의 역직렬화는 허용 객체 타입 목록 등으로 안전하게 처리하고, 안전하지 않다고 알려진 방식은 쓰지 않는다. | 자동 시험 | B | 시험: services/inv-ingest/test-int/inv-ingest.int.test.ts, services/inv-ingest/test/mapping.test.ts 외 4곳 |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | 자동 시험 | B | 시험: apps/console-host/src/pages/notices/model/notices.test.mjs, apps/console-host/src/pages/notices/ui/connected/connect… |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-2.2.1 | — | L1 | 입력이 업무·기능 기대를 만족하는지 허용 목록(값·패턴·범위)이나 미리 정한 규칙의 기대 구조·논리 한도로 검증하고, L1은 업무·보안 결정에 쓰는 입력에… | 자동 시험 | B | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts, services/ops-svc/test/audit-records-http.test.ts 외 7곳 |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: services/ops-svc/test/compliance-notices.http.test.ts, services/ops-svc/test/notice-templates.http.test.ts 외 2곳 |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/request-file-purge.int.test.ts, services/ops-svc/test/command-lifecycle-http.test.ts |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/command-lifecycle.int.test.ts, services/ops-svc/test/command-lifecycle-http.test.ts |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/approval-request.int.test.ts, services/ops-svc/test-int/command-lifecycle.int.test.ts 외… |
| v5.0.0-2.3.4 | — | L2 | 한정 수량 자원이 로직 조작으로 이중 예약되지 않도록 업무 수준 잠금을 쓴다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-action-http.test.ts, services/ops-svc/test/investigation-http.test.ts |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | 자동 시험 | B | 시험: services/ops-svc/test/compliance-notices.http.test.ts, services/ops-svc/test/notice-templates.http.test.ts 외 1곳 |
| v5.0.0-3.2.1 | — | L1 | API 응답·사용자가 올린 파일 등이 잘못된 문맥(HTML 등)으로 그려지지 않게 한다(`Sec-Fetch-*`, CSP sandbox… | 자동 시험 | B | 시험: services/ops-svc/test/bot-review-http.test.ts, services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-3.2.2 | — | L1 | HTML이 아니라 글로 보일 내용은 `textContent` 같은 안전한 렌더링 함수로 다룬다. | 자동 시험 | B | 시험: apps/console-host/src/pages/bot-review/ui/wiring.test.mjs, apps/console-host/src/pages/cancellation/model/live.test… |
| v5.0.0-3.3.1 | — | L1 | 쿠키에 `Secure`를 두고, `__Host-`를 쓰지 않으면 이름에 `__Secure-` 접두사를 붙인다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.3.2 | — | L2 | 쿠키마다 목적에 맞는 `SameSite`를 둬 CSRF 같은 공격 노출을 줄인다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.3.3 | — | L2 | 다른 호스트와 공유하도록 설계한 쿠키가 아니면 이름에 `__Host-` 접두사를 쓴다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.3.4 | — | L2 | 스크립트가 읽을 필요 없는 쿠키(세션 토큰 등)는 `HttpOnly`이고 그 값은 `Set-Cookie`로만 보낸다. | 자동 시험 | B | 시험: apps/console-host/src/pages/commands/model/command-actions.test.mjs, apps/console-host/src/pages/compliance/model/co… |
| v5.0.0-3.4.1 | — | L1 | 모든 응답에 HSTS를 둔다(최대 기간 1년 이상, L2부터 하위 도메인 포함). | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/platform-security.test.mjs |
| v5.0.0-3.4.2 | — | L1 | CORS `Access-Control-Allow-Origin`은 고정 값으로 두거나 요청의 `Origin`을 신뢰 출처 허용 목록과 대조해 정하고, `*`을… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.3 | — | L2 | HTTP 응답에 CSP를 둬 브라우저가 신뢰한 콘텐츠·자원만 싣고 실행하게 하고, 최소한 `object-src 'none'`·`base-uri 'none'`과… | 자동 시험 | B | 시험: apps/console-host/test/console-csp.test.mjs |
| v5.0.0-3.4.4 | — | L2 | 모든 응답에 `X-Content-Type-Options: nosniff`를 둔다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/platform-security.test.mjs |
| v5.0.0-3.4.5 | — | L2 | 리퍼러 정책을 둬 URL 경로·쿼리 같은 기술적 민감 데이터가 `Referer` 헤더로 제3자 서비스에 새지 않게 한다. | 자동 시험 | B | 시험: packages/config/headers/headers.test.mjs |
| v5.0.0-3.4.6 | — | L2 | 모든 HTTP 응답에 CSP `frame-ancestors`를 둬 기본적으로 끼워 넣을 수 없게 하고, 필요한 자원만 끼워 넣기를… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/platform-security.test.mjs |
| v5.0.0-3.5.1 | — | L1 | CORS 사전 요청에 기대지 않는다면 민감 기능 요청이 애플리케이션에서 왔는지 확인한다(위조 방지 토큰, safelisted가 아닌 헤더 요구 등). | 자동 시험 | B | 시험: apps/console-host/src/pages/notices/model/notice-actions.test.mjs |
| v5.0.0-3.5.2 | — | L1 | CORS 사전 요청에 기댄다면 사전 요청을 일으키지 않는 요청으로 그 기능을 부를 수 없게 한다(`Origin`·`Content-Type` 확인 등). | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-3.5.3 | — | L1 | 민감 기능은 GET·HEAD·OPTIONS 같은 안전 메서드가 아닌 POST·PUT·PATCH·DELETE 같은 메서드로 부르거나, `Sec-Fetch-*`… | 자동 시험 | B | 시험: services/ops-svc/test/bot-review-http.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-3.5.4 | — | L2 | 서로 다른 애플리케이션을 다른 호스트 이름에 둬 동일 출처 정책의 제한을 쓴다. | ID만 | B | 다른 곳 시험: apps/web/src/features/wallet-device-key/pwa-config.test.mjs, apps/web/src/features/wallet-device-key/sw-rules.t… |
| v5.0.0-3.5.5 | — | L2 | `postMessage`로 받은 메시지는 출처를 믿을 수 없거나 형식이 틀리면 버린다. | 해당 없음 | B | 해당 없음: 조사 화면은 창 메시지를 받지 않는다(리플레이 앱의 Worker를 없앴다, ADR-0666) |
| v5.0.0-3.7.1 | — | L2 | 지원이 끝났거나 안전하지 않은 클라이언트 기술(플러그인, Flash 등)을 쓰지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-3.7.2 | — | L2 | 애플리케이션이 통제하지 않는 다른 호스트로 자동 이동시킬 때는 허용 목록에 있는 곳으로만 보낸다. | 자동 시험 | B | 시험: apps/console-host/src/pages/dashboard/ui/live/live-widgets.test.mjs |
| v5.0.0-4.1.1 | — | L1 | 본문이 있는 모든 HTTP 응답에 실제 내용과 맞는 `Content-Type`을 두고, 텍스트·XML처럼 IANA 미디어 타입이 정하는 경우 안전한 문자… | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts, services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-4.1.2 | — | L2 | 브라우저로 직접 여는 사용자 화면만 HTTP에서 HTTPS로 자동 리디렉션하고, 그 밖의 서비스·엔드포인트는 리디렉션하지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-4.1.3 | — | L2 | 로드밸런서·프록시·BFF 같은 중간 계층이 넣어 애플리케이션이 쓰는 헤더(`X-Real-IP`·`X-Forwarded-*`·`X-User-ID` 등)는 최종… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-4.2.1 | — | L2 | 로드밸런서·방화벽 등 모든 구성요소가 HTTP 버전에 맞게 메시지 경계를 정해 요청 밀반입을 막는다(HTTP/1.x는 `Transfer-Encoding`이… | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-4.3.1 | — | L2 | 허용 쿼리 목록, 깊이·개수 제한, 쿼리 비용 분석 가운데 하나 이상으로 비싼 중첩 쿼리에 의한 GraphQL·데이터 계층 표현식 서비스 거부를 막는다. | 해당 없음 | B | 해당 없음: 이 기능은 GraphQL을 쓰지 않는다(조사 API는 REST다) |
| v5.0.0-4.3.2 | — | L2 | GraphQL을 외부에 공개하는 경우가 아니면 운영 환경에서 인트로스펙션을 끈다. | 해당 없음 | B | 해당 없음: 이 기능은 GraphQL을 쓰지 않는다 |
| v5.0.0-4.4.1 | — | L1 | 모든 WebSocket 연결에 WSS를 쓴다. | 해당 없음 | B | 해당 없음: WebSocket(연결을 열어 둔 채 서버와 브라우저가 주고받는 통신 방식)을 쓰지 않는다. 재생은 내려받은 데이터로 하고, 사건 목록은 다시 읽어 갱신한다 |
| v5.0.0-4.4.2 | — | L2 | WebSocket 첫 HTTP 핸드셰이크에서 `Origin`을 허용 출처 목록과 대조한다. | 해당 없음 | B | 해당 없음: WebSocket을 쓰지 않는다 |
| v5.0.0-4.4.3 | — | L2 | 표준 세션 관리를 쓸 수 없으면 세션 관리 요구사항을 따르는 전용 토큰을 쓴다. | 해당 없음 | B | 해당 없음: WebSocket을 쓰지 않는다 |
| v5.0.0-4.4.4 | — | L2 | 전용 WebSocket 세션 토큰은 인증된 HTTPS 세션으로 처음 받거나 검증한다. | 해당 없음 | B | 해당 없음: WebSocket을 쓰지 않는다 |
| v5.0.0-5.1.1 | — | L2 | 업로드 기능마다 허용 파일 형식·확장자·최대 크기(풀린 크기 포함)와, 최종 사용자가 내려받아 처리해도 안전하게 만드는 방법(악성 파일을 찾았을 때의 동작… | 자동 시험 | B | 시험: apps/console-host/src/pages/notices/model/notice-actions.test.mjs |
| v5.0.0-5.2.1 | — | L1 | 성능 저하나 서비스 거부 없이 처리할 수 있는 크기의 파일만 받는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/fraud-summary-export.int.test.ts, services/ops-svc/test/compliance-canon-scenarios.test.ts |
| v5.0.0-5.2.2 | — | L1 | 단독이든 zip 같은 압축 파일 안이든 받는 파일의 확장자가 기대한 것인지와 내용이 그 형식과 맞는지(매직 바이트, 이미지 다시 쓰기 등) 검증하고, L1은… | 자동 시험 | B | 시험: services/ops-svc/test/compliance-canon-scenarios.test.ts, services/ops-svc/test/fraud-evidence-domain.test.ts |
| v5.0.0-5.2.3 | — | L2 | 압축 파일은 풀기 전에 풀린 크기와 파일 수 상한을 확인한다. | ID만 | B | 다른 곳 시험: tools/perf-ledger/human-data.test.mjs (영역: services/ops-svc) |
| v5.0.0-5.3.1 | — | L1 | 신뢰하지 않는 입력으로 올라오거나 만들어져 공개 폴더에 저장된 파일은 HTTP 요청으로 직접 열어도 서버 쪽 코드로 실행되지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/compliance-canon-scenarios.test.ts, services/ops-svc/test/fraud-evidence-http.test.ts |
| v5.0.0-5.3.2 | — | L1 | 파일 작업 경로는 사용자가 보낸 파일 이름 대신 내부에서 만들거나 믿을 수 있는 값으로 만들고, 사용자 파일 이름·메타데이터를 써야 하면 엄격히 검증·정화해… | 자동 시험 | B | 시험: services/ops-svc/test/upload-paths.test.ts |
| v5.0.0-5.4.1 | — | L2 | JSON·JSONP·URL 파라미터에 담긴 것을 포함해 사용자가 보낸 파일 이름은 검증하거나 무시하고, 응답의 `Content-Disposition`에 파일… | 자동 시험 | B | 시험: services/ops-svc/test/compliance-canon-scenarios.test.ts, services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-5.4.2 | — | L2 | 내주는 파일 이름을 인코딩·정화해 문서 구조를 지키고 주입을 막는다. | ID만 | B | 다른 곳 시험: services/core-svc/test-int/image-store-s3.int.test.ts, services/core-svc/test/public-file-store.test.ts 외 3곳… |
| v5.0.0-5.4.3 | — | L2 | 신뢰하지 않는 출처의 파일은 백신으로 검사해 알려진 악성 파일을 내려주지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-http.test.ts |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: apps/console-host/src/pages/notices/model/notice-actions.test.mjs, apps/console-host/src/pages/notices/model/notices… |
| v5.0.0-8.1.2 | — | L2 | 인가 문서에 호출자 권한과 자원 속성(상태 등)에 따라 필드 수준 읽기·쓰기 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: apps/console-host/src/pages/compliance/model/compliance.test.mjs, apps/console-host/src/pages/compliance/ui/complian… |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/admin-password-change.int.test.ts, services/identity-svc/test/admin-password-change.t… |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/admin-accounts.int.test.ts, services/ops-svc/test-int/fan-lookup.int.test.ts 외 17곳 |
| v5.0.0-8.2.3 | — | L2 | 필드 수준 접근을 그 필드에 명시적 권한이 있는 호출자로 제한해 BOPLA를 막는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/fraud-graph-clickhouse.int.test.ts, services/ops-svc/test-int/fraud-graph-node-store.int.t… |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/compliance-notice.int.test.ts, services/ops-svc/test/approval-expiry-payout.test.ts 외 5곳 |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-11.1.1 | — | L2 | NIST SP 800-57 같은 키 관리 표준을 따르는 키 관리 정책과 키 수명 주기를 문서로 두고, 키를 필요 이상의 주체와 공유하지 않는다(공유 비밀은 두… | 자동 시험 | B | 시험: services/payment-svc/test/settlement-security-baseline.test.ts |
| v5.0.0-11.1.2 | — | L2 | 애플리케이션이 쓰는 모든 암호 키·알고리즘·인증서의 암호 목록을 만들어 정기적으로 갱신하고, 키마다 쓸 수 있는 곳과 없는 곳, 보호할 수 있는 데이터와 없는… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-11.2.1 | — | L2 | 업계에서 검증된 암호 구현(라이브러리, 하드웨어 가속 구현)을 쓴다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.2.2 | — | L2 | 난수·인증 암호화·MAC·해시 알고리즘, 키 길이, 라운드, 암호와 운용 모드를 언제든 바꿀 수 있고 키·비밀번호 교체와 데이터 재암호화도 할 수 있게… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-domain.test.ts |
| v5.0.0-11.2.3 | — | L2 | 모든 암호 기본 요소가 최소 128비트 보안 강도를 갖는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.3.1 | — | L1 | ECB 같은 안전하지 않은 블록 모드와 PKCS#1 v1.5 같은 약한 패딩을 쓰지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.3.2 | — | L1 | AES-GCM처럼 승인된 암호와 운용 모드만 쓴다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-11.3.3 | — | L2 | 암호화한 데이터를 인증 암호화(또는 승인된 암호와 MAC의 조합)로 무단 변경에서 보호한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/audit-chain-mac.int.test.ts |
| v5.0.0-11.4.1 | — | L1 | 서명·HMAC·KDF·난수 생성 등 일반 암호 용도에는 승인된 해시 함수만 쓰고 MD5 같은 금지 함수는 쓰지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.4.2 | — | L2 | 비밀번호는 현재 권고 파라미터를 적용한 승인된 비밀번호 해시 함수로 저장한다. | 해당 없음 | B | 해당 없음: 이 기능에는 비밀번호가 없다. 관리 계정 비밀번호는 auth.md 11.4.2가 판정한다 |
| v5.0.0-11.4.3 | — | L2 | 서명·데이터 인증·무결성에 쓰는 해시는 충돌 저항성과 알맞은 출력 길이를 갖추고, 출력은 충돌 저항이 필요하면 256비트 이상, 제2 역상 저항만 필요하면… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-domain.test.ts |
| v5.0.0-11.4.4 | — | L2 | 비밀번호에서 비밀 키를 만들 때 키 스트레칭 파라미터가 있는 승인된 KDF를 쓰고, 그 파라미터는 무차별 대입으로 키가 뚫리지 않게 보안과 성능을 맞춰 정한다. | 해당 없음 | B | 해당 없음: 비밀번호에서 키를 만들지 않는다 |
| v5.0.0-11.5.1 | — | L2 | 추측되면 안 되는 모든 난수와 문자열은 CSPRNG로 만들고 128비트 이상의 엔트로피를 갖는다(UUID는 이 조건을 만족하지 않는다). | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.6.1 | — | L2 | 키 생성·시드 생성과 디지털 서명 생성·검증에는 승인된 알고리즘과 운용 모드만 쓰고, 알려진 공격에 약한 키(페르마 인수분해에 약한 RSA 키 등)를 만들지… | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.1.1 | — | L1 | TLS 1.2와 1.3처럼 권장되는 최신 버전만 켜고 가장 최신 버전을 우선한다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.1.2 | — | L2 | 권장 암호 스위트만 켜고 가장 강한 스위트를 우선하며, L3는 순방향 비밀성을 주는 스위트만 지원한다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.1.3 | — | L2 | mTLS 클라이언트 인증서가 신뢰된 것인지 확인한 뒤에만 그 신원으로 인증·인가한다. | 다른 단계 | B | 운영 확인 · 구현 위치가 '(운영 설계만)'이다 |
| v5.0.0-12.2.1 | — | L1 | 클라이언트와 외부에 노출된 HTTP 서비스 사이의 모든 연결에 TLS를 쓰고, 안전하지 않거나 암호화되지 않은 통신으로 돌아가지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.2.2 | — | L1 | 외부에 노출된 서비스는 공인 TLS 인증서를 쓴다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.3.1 | — | L2 | 애플리케이션에 들어오고 나가는 모든 연결(모니터링·관리 도구, 원격 접속, 미들웨어, DB, 파트너 시스템, 외부 API 등)에 TLS 같은 암호화 프로토콜을… | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.3.2 | — | L2 | TLS 클라이언트가 서버 인증서를 검증한 뒤 통신한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.3.3 | — | L2 | 애플리케이션 안 내부 HTTP 서비스 사이의 모든 연결에 TLS 같은 전송 암호화를 쓰고, 안전하지 않거나 암호화되지 않은 통신으로 돌아가지 않는다. | 다른 단계 | B | 운영 확인 · 구현 위치가 '(운영 설계만)'이다 |
| v5.0.0-12.3.4 | — | L2 | 내부 서비스 사이 TLS는 신뢰한 인증서를 쓰고, 내부 발급·자체 서명 인증서를 쓰면 받는 서비스가 지정한 내부 CA와 지정한 자체 서명 인증서만 신뢰하게 한다. | 다른 단계 | B | 운영 확인 · 구현 위치가 '(운영 설계만)'이다 |
| v5.0.0-13.1.1 | — | L2 | 애플리케이션의 통신 필요(의존하는 외부 서비스, 사용자가 외부 위치를 줄 수 있는 경우 포함)를 모두 문서화한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-13.2.1 | — | L2 | 표준 사용자 세션을 쓰지 않는 백엔드 구성 요소 사이 통신을 개별 서비스 계정·단기 토큰·인증서로 인증하고, 바뀌지 않는 비밀번호·API 키를 쓰지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.2.2 | — | L2 | 백엔드 통신을 최소 권한 계정으로 한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/event-cancellation-rls.int.test.ts, services/ops-svc/test-int/evidence-object-store.int.te… |
| v5.0.0-13.2.3 | — | L2 | 서비스 인증에 기본 자격 증명을 쓰지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.2.4 | — | L2 | 애플리케이션이 통신할 수 있는 외부 자원의 허용 목록을 정의한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-ai-providers.int.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-13.2.5 | — | L2 | 서버가 요청을 보내거나 자원을 불러올 수 있는 대상의 허용 목록을 설정한다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-http.test.ts |
| v5.0.0-13.3.1 | — | L2 | 키 보관소 같은 비밀 관리 도구로 백엔드 비밀을 안전하게 만들고 저장·접근 통제·폐기하며, 소스 코드와 빌드 산출물에 비밀을 넣지 않고, L3는 HSM 같은… | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.3.2 | — | L2 | 비밀 자산 접근은 최소 권한 원칙을 따른다. | 자동 시험 | B | 시험: services/ops-svc/test/entry-mode-writer.test.ts |
| v5.0.0-13.4.1 | — | L1 | 배포물에 `.git`·`.svn` 같은 소스 관리 메타데이터가 없거나, 있어도 외부와 애플리케이션 모두 접근할 수 없다. | 자동 시험 | B | 시험: tools/ci/image-smoke.test.mjs |
| v5.0.0-13.4.2 | — | L2 | 운영 환경의 모든 구성요소에서 디버그 모드를 끈다. | 자동 시험 | B | 시험: packages/platform/test/problem.test.ts |
| v5.0.0-13.4.3 | — | L2 | 의도한 경우가 아니면 웹 서버가 디렉터리 목록을 보여 주지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-13.4.4 | — | L2 | 운영 환경에서 HTTP TRACE 메서드를 지원하지 않는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-13.4.5 | — | L2 | 내부 API 문서와 모니터링 엔드포인트는 의도한 경우가 아니면 노출하지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-14.1.1 | — | L2 | 애플리케이션이 만들고 처리하는 민감 데이터를 Base64·JWT 본문처럼 인코딩만 된 것까지 모두 찾아, 따라야 할 데이터 보호·개인정보 법규와 표준을 반영한… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-14.1.2 | — | L2 | 보호 등급마다 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, DB 수준 암호화, 개인정보 보호 기술 같은 보호 요구사항을… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-14.2.1 | — | L1 | 민감 데이터는 HTTP 본문이나 헤더로만 서버에 보내고 URL·쿼리 문자열에 넣지 않는다. | 자동 시험 | B | 시험: apps/console-host/src/pages/audit/ui/audit-ui.test.mjs, apps/console-host/src/pages/commands/model/command-actions.t… |
| v5.0.0-14.2.2 | — | L2 | 민감 데이터가 로드밸런서·애플리케이션 캐시 같은 서버 구성요소에 캐시되지 않게 하거나 사용 뒤 안전하게 지운다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts, services/ops-svc/test/investigation-http.test.ts |
| v5.0.0-14.2.3 | — | L2 | 정의된 민감 데이터를 신뢰하지 않는 제3자(사용자 추적 도구 등)에게 보내지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-14.2.4 | — | L2 | 보호 등급 문서에 정한 대로 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, 개인정보 보호 기술을 구현한다. | ID만 | B | 다른 곳 시험: apps/web/src/features/session-cleanup/expired.test.mjs, loadtest/e2e/v0-rehearsal.e2e.mjs 외 44곳 (영역:… |
| v5.0.0-14.3.1 | — | L1 | 클라이언트나 세션이 끝나면 브라우저 DOM 같은 클라이언트 저장소에서 인증 뒤 받은 데이터를 지우고, 서버에 연결되지 않을 때도 클라이언트가 스스로 지울 수… | 자동 시험 | B | 시험: apps/console-host/src/pages/investigation-case/model/investigation-case.test.mjs |
| v5.0.0-14.3.2 | — | L2 | 민감 데이터가 브라우저에 캐시되지 않게 `Cache-Control: no-store` 등 캐시 방지 헤더를 둔다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-14.3.3 | — | L2 | 브라우저 저장소(localStorage, sessionStorage, IndexedDB, 쿠키)에 세션 토큰 말고는 민감 데이터를 두지 않는다. | 자동 시험 | B | 시험: apps/console-host/src/pages/settlements/storage.test.mjs |
| v5.0.0-15.1.1 | — | L1 | 취약한 서드파티 구성요소와 라이브러리 갱신의 위험 기반 조치 기한을 문서에 정한다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs, tools/ci/vuln-deadline.test.mjs |
| v5.0.0-15.1.2 | — | L2 | 모든 서드파티 라이브러리의 목록(SBOM)을 유지하고, 미리 정한 믿을 수 있고 계속 관리되는 저장소에서 오는지 확인한다. | 자동 시험 | B | 시험: tools/ci/sbom-find.test.mjs |
| v5.0.0-15.1.3 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능을 문서에 밝히고, 그 남용으로 가용성을 잃지 않는 방법과 응답 만들기가 호출자의 시간 초과보다 길어지지 않게 하는… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-15.2.1 | — | L1 | 문서에 정한 갱신·조치 기한을 넘긴 구성요소가 없다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs |
| v5.0.0-15.2.2 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능에 문서대로 가용성 방어를 구현한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-15.2.3 | — | L2 | 운영 환경에는 필요한 기능만 두고 시험 코드·예제·개발 기능을 노출하지 않는다. | 자동 시험 | B | 시험: deploy/policies/test/kyverno-policies.test.mjs |
| v5.0.0-15.3.1 | — | L1 | 데이터 객체에서 필요한 필드만 돌려준다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-http.test.ts |
| v5.0.0-15.3.2 | — | L2 | 백엔드가 외부 URL을 부를 때 의도하지 않은 리디렉션을 따라가지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-15.3.3 | — | L2 | 컨트롤러·액션마다 허용 필드를 제한해 대량 할당 공격을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-15.3.4 | — | L2 | 모든 프록시·미들웨어가 사용자의 원래 IP를 최종 사용자가 조작할 수 없는 신뢰 필드로 넘기고, 애플리케이션·웹 서버는 그 값을 로그와 레이트 리밋 같은 보안… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-15.3.5 | — | L2 | 변수 타입을 확인하고 엄격한 동등·비교 연산을 써서 타입 혼동을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-15.3.6 | — | L2 | 프로토타입 오염을 막도록 JavaScript를 작성한다(객체 리터럴 대신 `Set`·`Map` 등). | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-15.3.7 | — | L2 | HTTP 파라미터 오염 공격을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-16.1.1 | — | L2 | 기술 스택의 계층마다 어떤 이벤트를 어떤 형식으로 기록하는지, 로그를 어디에 두고 어디에 쓰는지, 접근을 어떻게 통제하는지, 얼마나 보관하는지를 적은 로그… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-16.2.1 | — | L2 | 로그 항목에 언제, 어디서, 누가, 무엇을 같은 조사용 메타데이터를 넣는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/command-lifecycle.int.test.ts, services/ops-svc/test/approval-tick.test.ts 외 3곳 |
| v5.0.0-16.2.2 | — | L2 | 로그 구성요소의 시각을 동기화하고 UTC 또는 시간대 오프셋을 쓴다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.2.3 | — | L2 | 로그 목록에 적힌 파일과 서비스로만 로그를 저장·전송한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-16.2.4 | — | L2 | 쓰고 있는 로그 처리기가 로그를 읽고 서로 연관 지을 수 있게 하고, 되도록 공통 로그 형식을 쓴다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.2.5 | — | L2 | 민감 데이터는 보호 등급에 따라 로그에 남긴다(자격 증명·결제 정보는 남기지 않고, 일부는 해시·마스킹). | 자동 시험 | B | 시험: services/ops-svc/test-int/fraud-graph-clickhouse.int.test.ts, services/ops-svc/test/audit-intake-payout-account.test… |
| v5.0.0-16.3.1 | — | L2 | 성공·실패를 포함한 모든 인증 작업을 기록하고, 인증 방식이나 쓴 인증 요소 같은 메타데이터도 남긴다. | 자동 시험 | B | 시험: services/identity-svc/test/legal-access-log.test.ts |
| v5.0.0-16.3.2 | — | L2 | 실패한 인가 시도를 기록하고, L3는 민감 데이터 접근을 포함한 모든 인가 결정을 그 데이터는 빼고 기록한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/fan-lookup.int.test.ts, services/ops-svc/test/approval-lifecycle-http.test.ts 외 9곳 |
| v5.0.0-16.3.3 | — | L2 | 문서화한 보안 이벤트와 보안 통제를 우회하려는 시도를 기록한다. | 자동 시험 | B | 시험: services/ops-svc/test/audit-intake-seller-change.test.ts, services/ops-svc/test/bot-review-judgement.test.ts 외 3곳 |
| v5.0.0-16.3.4 | — | L2 | 예상하지 못한 오류와 보안 통제 실패를 기록한다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-alerts-and-log-lines.test.ts, services/ops-svc/test/fraud-evidence-http.test.ts |
| v5.0.0-16.4.1 | — | L2 | 모든 로그 구성요소가 로그 주입을 막도록 데이터를 인코딩한다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.4.2 | — | L2 | 로그를 권한 없는 접근과 수정에서 보호한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/audit-chain-mac.int.test.ts, services/ops-svc/test-int/fraud-evidence.int.test.ts |
| v5.0.0-16.4.3 | — | L2 | 로그를 분석·탐지·경보용으로 논리적으로 분리된 시스템에 안전하게 보낸다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-16.5.1 | — | L2 | 예상하지 못한 오류나 보안상 민감한 오류에는 일반 메시지를 돌려주고 내부 정보를 드러내지 않는다. | ID만 | B | 다른 곳 시험: apps/scanner/test/judge.test.ts, deploy/gateways/test/limits-errors.test.mjs 외 9곳 (영역: apps/console-host… |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | 자동 시험 | B | 시험: apps/console-host/src/shared/lib/remotes/remote-loader.test.mjs |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| v5.0.0-1.2.10 | — | L3 | CSV·수식 삽입을 막는다. CSV를 내보낼 때 RFC 4180 §2.6·§2.7의 이스케이프 규칙을 따르고, CSV·XLSX 같은 스프레드시트 형식에서는 칸… | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-2.3.5 | — | L3 | 고가치 업무 흐름에는 여러 사람의 승인을 요구한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/command-lifecycle-http.test.ts |
| v5.0.0-3.4.8 | — | L3 | 문서를 그리는 응답에 COOP `same-origin`이나 `same-origin-allow-popups`를 둔다. | ID만 | B | 다른 곳 시험: apps/web/src/_app/security/page-headers.test.mjs, packages/config/headers/headers.test.mjs 외 2곳 (영역:… |
| v5.0.0-3.6.1 | — | L3 | 외부에 둔 클라이언트 자산은 정적이고 버전이 붙은 자원을 SRI로 검증할 때만 쓰고, 안 되면 자원마다 보안 결정으로 문서에 남긴다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-8.3.3 | — | L3 | 객체 접근은 대신 호출하는 서비스가 아니라 원래 요청한 주체의 권한으로 판정한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/investigation-store.int.test.ts, services/ops-svc/test/investigation-http.test.ts 외 1곳 |
| v5.0.0-8.4.2 | — | L3 | 관리 화면 접근에는 지속적인 신원 확인, 기기 보안 상태 평가, 맥락 위험 분석 같은 여러 겹의 보안을 두고, 네트워크 위치나 신뢰 단말만으로 인가하지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/command-lifecycle-http.test.ts |
| v5.0.0-14.2.6 | — | L3 | 기능에 필요한 최소한의 민감 데이터만 돌려주고, 전체가 필요하면 사용자가 일부러 볼 때가 아니면 화면에서 가린다. | 자동 시험 | B | 시험: apps/console-host/src/entities/fraud-case/model.test.mjs, apps/console-host/src/pages/cs-inbox/review-panel.test.mjs |
| v5.0.0-14.2.7 | — | L3 | 민감 정보에 보존 등급을 매기고, 쓸모없어진 데이터를 정한 일정이나 상황에 따라 자동으로 지운다. | 자동 시험 | B | 시험: services/inv-ingest/test-int/inv-ingest.int.test.ts |
| v5.0.0-14.2.8 | — | L3 | 사용자가 올린 파일의 메타데이터에서 민감 정보를 지운다. | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-domain.test.ts |
| v5.0.0-15.4.2 | — | L3 | 자원 상태 확인과 그 상태에 따른 동작을 원자적으로 해서 확인 시점과 사용 시점의 경합(TOCTOU)을 막는다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/fraud-lock-race.int.test.ts, services/ticket-svc/test/fraud-lock-expiry.test.ts 외 2곳 |
