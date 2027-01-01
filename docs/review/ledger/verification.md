# 완성 장부: verification

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/verification.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |
| B | 137 | 0 | 24 | 1 | 3 | 2 | 1 | 0 | 2 | 170 |
| 합계 | 140 | 0 | 24 | 1 | 3 | 2 | 1 | 0 | 2 | 173 |

## docs/verification.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| V-T1 | — | `queue` 명세에서 세대 확인을 빼고 모델 검사 | 옛 리더의 쓰기가 반영되는 반례가 나오고, 반례 경로가 결과 파일에 남는다. 2026-11-02: 리더 범위의 변형 `queue_no_fencing`에서 장애… | 자동 시험 | B | 시험: tools/ci/changes.test.mjs, tools/spec-check/fetch-tools.test.mjs 외 1곳 |
| V-T2 | — | α=0.05, β=0.0005로 만든 합성 점 6개를… | 계수를 ±5% 안에서 되찾고, 정점과 필요한 N을 출력한다 | 자동 시험 | B | 시험: tools/perf-ledger/f082.test.mjs |
| V-T3 | — | 발생기가 반복을 시작하지 못한 측정을 수집 | `valid: false`와 무효 사유가 manifest에 남는다 | 자동 시험 | B | 시험: loadtest/e2e/v0-rehearsal.e2e.mjs, loadtest/test/review060.test.mjs 외 1곳 |
| V-T4 | — | `local-1k`·`local-10k`·`local-100k` v1의… | 설계 식의 ±10% [가정] 안이면 100만 값이 '외삽(설계 식)'으로 표시된다. 결과(F-08-2, 2026-12-16 정리): v1 1천·1만 유효·10만… | 측정 | B | F-08-2 · 창 1(2026-11-24~25, 2GiB 편차) K1 v1: 1천 1/3 pass, 1만 0/3 pass, 10만 r1·r2 두 번 연속 무효(발생기 dropped 약 3,000·1,300)·r3… |
| V-T5 | — | 외부 한도 대조표에서 설계 피크가 한도의 80%를 넘는 행 | 문제 대장에 그 행이 있다(R-58) | 사람 확인 | B | F-08-2 · 2026-11-25 표 읽기(데이터 표만): §4에서 80% 넘는 행 셋 — CloudFront 배포 요청(30만/25만=120%, 200만 40만=160%), 토스페이먼츠… |
| V-T6 | — | G-02 대체 장애(로컬 좌석 Redis 주 노드 강제 종료) | 그 회차 구매 요청이 503으로 미뤄지고, 이중 홀드와 오버셀은 0이다. 미룬 시간과 세대 오름이 성능 장부 시간선에 남는다(ADR-0121) | 측정 | B | 구간 측정 · G-02 대체 장애(로컬 좌석 Redis 주 노드 강제 종료) |
| V-T7 | — | 빈 PC에서 데모 재현 스크립트 실행 | 한 명령으로 시연 흐름이 뜨고, 걸린 시간이 기록된다 | 자동 시험 | B | 시험: tools/local/demo-images.test.mjs, tools/local/demo-seed.test.mjs 외 1곳 |
| V-T8 | — | 선택 보정 스택의 `ttl`이 지난다 | 다음 정리 실행 때 삭제된다. 실패하면 SEV2(docs/devops.md D-T16)로 다룬다 | 다른 단계 | B | INF-050 · 실제 AWS의 데모 스택이 지난 뒤 지워지는지 본다 |
| V-T9 | — | 온세일 SEV1 규칙의 배수를 10에서 11로 바꾸고 promtool… | 10배 경계 사례가 실패해 `alert-check`가 PR을 막는다(ADR-0069) | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T10 | — | 요청마다 DB 연결 하나를 돌려주지 않는 판으로 purchase-svc… | DB 연결 수와 열린 FD의 기울기가 기준을 넘어 NFR-027 '불합격'이 장부에 남는다. 고친 판은 같은 조건에서 통과한다 | 측정 | B | MSR-050 · 연결을 돌려주지 않는 판의 장시간 시험 |
| V-T11 | — | 처리량 급감 규칙에 첫 홀드 성공 → 결제 접수 비율을 기준선의… | 49%·101건인 경우만 울린다. 같은 여정의 예산 SEV1이 있으면 경로 시험에서 억제된다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-140.test.mjs, packages/platform/test-int/alertmanager-flow.int.test.ts |
| V-T12 | — | 로컬에서 초당 3만 건을 한 회차에 몰아 30분 돌린다(§3.7) | 심장 박동 신선도의 1분 p95가 5초 미만이고 누락률은 0.1% 미만이다. 결과가 '실측(PC)'으로 성능 장부에 남는다 | 측정 | B | OPS-170 · 초당 3만 건을 한 회차에 30분 |
| V-T13 | — | V-T12 중간에 `ops-rt` 파드를 강제 종료한다. 같은 거래… | 재시작 뒤 판매 좌석·금액 누적이 정답과 같다(두 번 세지 않는다, docs/streaming.md ST-T1) | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts |
| V-T14 | — | 텔레메트리 토픽에서 파티션 하나에만 사건이 오고 나머지는 비어 있다… | 켬: 1초 칸이 계속 나오고 신선도가 정상이다. 끔: 1초 칸은 그대로 나오지만 심장 박동이 끊긴 파티션 때문에 신선도가 나빠져 보이고, 3분 뒤… | 빈칸 | B | — |
| V-T15 | — | ClickHouse를 30초 멈춘다 | 작업자는 묶음을 버리지 않고 그 파티션 소비를 멈췄다가, 돌아오면 이어 싣는다. 누락은 0이고 그동안 신선도가 나빠져 보이며, 삽입 재시도가 이어지면 SEV3가… | 빈칸 | B | — |
| V-T16 | — | 표준 칸 목록에서 0.2를 빼거나 Envoy 설정에만 다른 칸을 둔 PR | `alert-check`의 칸 검사가 PR을 막는다(ADR-0077) | 자동 시험 | B | 시험: tools/ci/alert-check.test.mjs |
| V-T17 | — | 다른 프로세스로 호스트 CPU를 90%까지 채운 채 진입 서버 8대… | manifest에 '호스트 포화'가 남고, 비례 효율과 설계 식 계산에서 그 점이 빠진다. 장부 행은 지워지지 않는다 | 자동 시험 | B | 시험: loadtest/test/entry-scale.test.mjs, tools/perf-ledger/f082.test.mjs |
| V-T18 | — | 세 구성 비교(§3.8)의 실행을 수집한다 | 세 구성의 실행이 같은 실험 묶음으로 장부에 남는다. 구성 사이 차이가 3회 반복 편차 안이면 '차이 없음'으로 표시된다 | 측정 | B | HOT-500 · 2026-11-27 동결 로컬 트랙 계획·시험(측정 준비) 끝, 측정 전(미측정). 세 구성 가운데 로컬은 (가) 한 프로세스 합본·(나) 역할별 배포만 재고, (다) 10개 서비스는 로컬 v1… |
| V-T19 | — | 관제 실시간 표의 한계 찾기(§3.7): 입력을 초당 3만 건부터… | 신선도 p95가 5초를 넘거나 ClickHouse가 포화되는 첫 지점(입력 건수, 조회 p95, CPU)이 '실측(PC)'으로 성능 장부에 남고… | 측정 | B | F-04-8 · 2026-12-02 사다리(실측(PC), 18:42~19:14 KST, `f3ba0ab27` 트리에서 18:41 빌드). 요청 사다리: 2,000건/초 60초는 도구 pass(3,315ms)이나… |
| V-T20 | ① | 긁기·평가 간격 설정 검사와 운영 간격 경보 시험(기술 검토… | ①은 `alert-check`가 PR을 막는다. | 자동 시험 | B | 시험: tools/ci/alert-check.test.mjs |
| V-T20 | ② | 긁기·평가 간격 설정 검사와 운영 간격 경보 시험(기술 검토… | ②은 `alert-check`가 PR을 막는다. | 자동 시험 | B | 시험: tools/ci/alert-check.test.mjs |
| V-T20 | ③ | 긁기·평가 간격 설정 검사와 운영 간격 경보 시험(기술 검토… | ③은 `alert-check`가 PR을 막는다. | 자동 시험 | B | 시험: tools/ci/alert-check.test.mjs |
| V-T20 | ④ | 긁기·평가 간격 설정 검사와 운영 간격 경보 시험(기술 검토… | ④에서 20초 창 식이 빈 값을 내지 않고, 10배 바로 아래는 안 울리며 10배를 넘으면 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ① | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ① 두 창 모두 넘을 때만 SEV1이고 `event_id`·`journey`가 달린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ② | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ② 두 창 모두 넘을 때만 SEV2이고, 결제 확정에는 3배 경보가 없다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ③ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ③ 1.1%·서킷·오류·첫 호출 429는 그 결제사의 SEV2를 울리고 0.9%·재전송 429만으로는 울리지 않는다. 울리는 동안 `pg_cause` 상태가… | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ④ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ④ p99·오류율이 넣은 값과 같고, 요청이 없으면 0, long polling만 느리면 p99가 그대로, 긁히지 않으면 값이 없다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ⑤ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ⑤ 진행 중인 회차마다 여정별 0·1이 나오고, 요청이 없으면 0, 긁히지 않으면 값이 없으며, 진행하지 않는 회차에는 값이 없다. 0.49는 0, 0.51은… | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ⑥ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ⑥ 바로 아래는 울리지 않고 두 창 모두 위면 울린다(1배는 SEV3) | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ⑦ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ⑦ 남은 예산이 1 − (실패 합 ÷ 전체 합) ÷ (1 − 목표)와 같다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T51 | ⑧ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ⑧ 온세일·상태 묶음은 5초, 28일 경보 묶음은 30초, `agg5m:` 묶음은 5분, `slo-fast`는 5초다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs, tools/ci/prom-rules.test.mjs |
| V-T51 | ⑨ | SLO 기록 규칙과 번 레이트 경보(추천 적용 2026-11-23… | ⑨ 기다림만 있으면 실패 비율이 0이고 경보가 없다. 진짜 503을 더하면 기다림을 뺀 요청을 분모로 한 비율이 나오고 SEV1이 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/slo-rules.test.mjs |
| V-T52 | ① | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ① 1.1%·첫 429·81%만 울리고 0.9%·재전송 429·79%는 울리지 않는다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ② | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ② 21ms·27시간·갱신 예정 뒤 절반 아래만 울리고 그 아래는 울리지 않는다(인증서는 갱신 예정 전·절반 위가 SEV3, 절반 아래가 SEV2) | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ③ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ③ 121초·11건만 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ④ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ④ 1건·1회만 울리고 다른 `reason`은 울리지 않는다 | 자동 시험 | B | 시험: deploy/platform/observability/test/edge-failures.test.mjs, deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑤ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑤ 2시간·12시간 남음과 기한 초과 1건만 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑥ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑥ 임계 바로 위만 울리고, 거래·제어 오프라인은 SEV1, 텔레메트리는 SEV2다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑦ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑦ 1분에 0보다 크면 울리고, 보류는 결제·주문만 SEV2다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑧ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑧ 한 시간 2회·10분 5회부터 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑨ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑨ 값이 1·0보다 클 때만 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑩ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑩ 보내기 실패·받기 거절·판정 전 버림이 5분 넘게 0보다 크거나 큐가 80%를 넘거나 수집량이 5분 동안 0일 때 울린다 | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑪ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑪ 실제 저장소가 통과하고, 이름·라벨·주석·임계를 하나 바꾼 사본은 `alert-check`와 정적 시험이 막는다(새 묶음·경보 개수와 새 파일도 본다) | 자동 시험 | B | 시험: tools/ci/alert-rules.test.mjs |
| V-T52 | ⑫ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑫ 5분 지속 뒤에만 서비스별 SEV3이고 한 번 튄 값은 울리지 않으며, 같은 서비스의 0 시계열이 `NO_KEY` 증가를 가리지 않는다. `pay`… | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T52 | ⑬ | 나머지 경보 규칙(추천 적용 2026-11-24, F-01-10 계획… | ⑬ 지연이 300초를 넘고 진행 중인 회차(`admission_target`)가 있을 때 토픽마다 SEV3 하나이고(경보 라벨 `topic`, 300초 이하… | 자동 시험 | B | 시험: deploy/platform/observability/test/ops-100.test.mjs |
| V-T54 | ① | 경보 규칙 검사와 Alertmanager 묶기·억제(추천 적용… | ① 실제 저장소는 통과하고 나머지는 모두 막으며, 막은 파일과 경보 이름을 찍는다 | 자동 시험 | B | 시험: tools/ci/alert-check.test.mjs |
| V-T54 | ② | 경보 규칙 검사와 Alertmanager 묶기·억제(추천 적용… | ② `pod`·`event_id`만 읽는 판은 통과하고 나머지는 막는다 | 자동 시험 | B | 시험: tools/ci/alert-check.test.mjs |
| V-T54 | ③ | 경보 규칙 검사와 Alertmanager 묶기·억제(추천 적용… | ③ 같은 회차·여정의 둘은 운영 채널에 한 알림(몸 하나에 경보 둘)으로, 다른 회차는 따로, 회차 라벨 없는 둘은 한 알림으로 온다. 묶음 값을 바꾼 설정은… | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-grouping.int.test.ts |
| V-T54 | ④ | 경보 규칙 검사와 Alertmanager 묶기·억제(추천 적용… | ④ 같은 회차·여정의 SEV2만 눌려 운영 채널에 오지 않고, 경보 목록 API에서 그 SEV2의 `inhibitedBy`가 SEV1이며 목록에서 지워지지… | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-grouping.int.test.ts |
| V-T54 | ⑤ | 경보 규칙 검사와 Alertmanager 묶기·억제(추천 적용… | ⑤ 둘 다 운영 채널에 오고, 주석이 빈 쪽의 문구에만 '런북 없음'이 있다 | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-grouping.int.test.ts |
| V-T54 | ⑥ | 경보 규칙 검사와 Alertmanager 묶기·억제(추천 적용… | ⑥ 온콜 호출 받는 곳에만 가고 운영 채널·티켓·증거 수집기에는 가지 않는다 | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-grouping.int.test.ts |
| V-T55 | ① | 로컬 Prometheus 경보 싣기(W2-ALERTS, OPS-460… | ① 묶음이 있고 경보 이름이 목록과 같다 | 자동 시험 | B | 시험: deploy/platform/observability/test/local-alerts.test.mjs |
| V-T55 | ② | 로컬 Prometheus 경보 싣기(W2-ALERTS, OPS-460… | ② 다섯 칸이 모두 같다 | 자동 시험 | B | 시험: deploy/platform/observability/test/local-alerts.test.mjs |
| V-T55 | ③ | 로컬 Prometheus 경보 싣기(W2-ALERTS, OPS-460… | ③ 운영 전용 경보가 없고 `rule_files`가 `/etc/prometheus/rules.yaml` 하나다 | 자동 시험 | B | 시험: deploy/platform/observability/test/local-alerts.test.mjs |
| V-T55 | ④ | 로컬 Prometheus 경보 싣기(W2-ALERTS, OPS-460… | ④ 검사를 통과하고 조사 수집 경보만 울리며 `pay` `NO_KEY`는 로컬에서 아무 경보도 없다 | 자동 시험 | B | 시험: deploy/platform/observability/test/local-alerts.test.mjs |
| V-T56 | ① | 화면 텔레메트리 입구·수집기(F-01-12, OPS-070… | ① 세 경로만 POST이고 다른 메서드는 405 `Allow: POST`, 65,537바이트는 413, 쿠키·인증·원본 확인 머리는 수집기에 닿지 않는다. 원본… | 자동 시험 | B | 시험: deploy/gateways/test/telemetry-ingress.test.mjs, tools/ci/browser-sentry.test.mjs 외 1곳 |
| V-T56 | ② | 화면 텔레메트리 입구·수집기(F-01-12, OPS-070… | ② 204·본문 없음, `app`·`route`·`device_class` 라벨이 계약과 같고, 히스토그램·카운터가 표본만큼 증가한다. `sampleRate`는… | 자동 시험 | B | 시험: services/telemetry-ingest/test/rum-ingest.test.ts |
| V-T56 | ③ | 화면 텔레메트리 입구·수집기(F-01-12, OPS-070… | ③ 415·413·405, 헤더/본문 앱 불일치는 `app_rejected`, 상한 밖 경로는 `_other`, 같은 `eventKey`는… | 자동 시험 | B | 시험: services/telemetry-ingest/test/ingest-reject.test.ts |
| V-T56 | ④ | 화면 텔레메트리 입구·수집기(F-01-12, OPS-070… | ④ CSP 지시어는 아는 값만 라벨로 쓰고 나머지는 `other`, 오류 봉투는 204와 `path="err"`로 센다. 주소·사용자 식별값은 라벨·로그에 없다 | 자동 시험 | B | 시험: services/telemetry-ingest/test/csp-error-ingest.test.ts |
| V-T56 | ⑤ | 화면 텔레메트리 입구·수집기(F-01-12, OPS-070… | ⑤로컬 kind에서 `search_results_shown_total{app="web",route="/search"}`가 1 이상이고, 파트너·관제·스캐너 앱… | 자동 시험 | B | 시험: deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs, tools/local/e2e/telemetry-browser.e2e.mjs 외 3곳 |
| V-T25 | ① | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ①은 판정하고 manifest `k6_plan`·`k6_eval`에 원천, 자료 이름·판·해시, 출처 표시 문구, 조정용·판정용을 나눈 씨앗값… | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ② | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ②은 판정하지 않고 실행을 거부한다(측정 폴더 없음, 종료 코드 1). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ③ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ③은 판정하지 않고 실행을 거부한다(측정 폴더 없음, 종료 코드 1). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ④ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ④는 같은 계산을 하지만 `plan_verdict`가 `REHEARSAL`(리허설)이다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ⑤ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ⑤은 판정하지 않고 실행을 거부한다(측정 폴더 없음, 종료 코드 1). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ⑥ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ⑥은 판정하지 않고 실행을 거부한다(측정 폴더 없음, 종료 코드 1). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ⑦ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ⑦은 사전 등록 판정(N:C)을 하지 않고 `k6_eval.live_fp`(분자 상한·분모 하한·오탐 상한, 각 구간 단측 97.5%… | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ⑧ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ⑧은 판정하지 않고 실행을 거부한다(측정 폴더 없음, 종료 코드 1). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T25 | ⑨ | K6 사람 오탐의 사람 단위 확인(ADR-0112, 원천은 추천 적용… | ⑨는 오탐을 세지 않고 `plan_verdict`가 `UNMEASURABLE`(측정 무의미)이며 K6 사람 쪽을 합격으로 세지 않는다(보류. 가중치나 기준을… | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T21 | — | 법정 접속기록 갈래, 접속기록 DB 정지(기술 검토 높음-21… | 적재 행 수가 보낸 수와 같다(모자람 0, 같은 묶음이 다시 들어간 중복은 따로 센다). 넣기 실패·받기 거절은 0이다. 멈춘 동안 큐 사용률·보내기 실패… | 자동 시험 | B | 시험: tools/ci/access-log-config.test.mjs, tools/ci/access-log-reconcile.test.mjs |
| V-T22 | — | 법정 접속기록 갈래, 에이전트 재시작과 노드 비우기(기술 검토… | 두 실행 모두 모자람 0, identity-svc 줄의 빈 일련번호 0이다. 노드 비우기에서 에이전트가 디스크 큐를 비우고 멈추는 종료 순서와 유예 시간을 이… | 자동 시험 | B | 시험: tools/ci/access-log-config.test.mjs, tools/ci/access-log-reconcile.test.mjs |
| V-T23 | — | 접속기록 하루 사본 복원(기술 검토 높음-21, RB-38): 8일 전… | 되살린 행 수와 파일 SHA-256이 일 해시 앵커와 같다. 7일 백업 밖의 날짜도 되살아난다. 사본 버킷에서 보존 기간 안의 파일 지우기는 거부된다 | 자동 시험 | B | 시험: tools/ci/access-log-config.test.mjs, tools/ci/access-log-reconcile.test.mjs |
| V-T24 | — | 알림·웹훅 발송 원장의 임대와 재시도(ADR-0109): 발송 워커… | 같은 행을 두 워커가 동시에 맡지 않는다. 임대가 끝난 뒤 다른 워커가 같은 `webhook-id`로 다시 보낸다. 마지막 시도까지 실패하면 DEAD가 되고… | 자동 시험 | B | 시험: deploy/platform/observability/test/notify.test.mjs, services/core-svc/test-int/webhook-lease-concurrent.int.test.ts… |
| V-T34 | ① | 파트너 웹훅 SSRF 막기(추천 적용 2026-10-28, 기술 검토… | ①은 모두 400 `webhook-url-not-allowed`이고 사유가 맞다. | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts |
| V-T34 | ② | 파트너 웹훅 SSRF 막기(추천 적용 2026-10-28, 기술 검토… | ②는 연결 전에 거부되어 사설 주소로 나간 패킷이 0이다. | 자동 시험 | B | 시험: services/core-svc/test/https-transport.test.ts |
| V-T34 | ③ | 파트너 웹훅 SSRF 막기(추천 적용 2026-10-28, 기술 검토… | ③은 리디렉션을 따르지 않고 실패로 기록한다. | 자동 시험 | B | 시험: services/core-svc/test/https-transport.test.ts |
| V-T34 | ④ | 파트너 웹훅 SSRF 막기(추천 적용 2026-10-28, 기술 검토… | ④는 64KiB·10초 [가정]에서 끊는다. | 자동 시험 | B | 시험: services/core-svc/test/https-transport.test.ts |
| V-T34 | ⑤ | 파트너 웹훅 SSRF 막기(추천 적용 2026-10-28, 기술 검토… | ⑤는 NetworkPolicy로 막힌다(EKS VPC CNI의 `except` 처리는 운영 계정에서 같은 시험으로 확인한다). 연결: FR-025… | 미검증 | B | 새 기능 · 웹훅 발송 배포 단위와 바깥 나가기 규칙이 없다 |
| V-T26 | — | 새 상품 유형 추가 리드타임(ADR-0101): 기본 유형… | 첫 커밋부터 데모 배포까지의 리드타임과, 그 변경에 DDL이 0건인지(마이그레이션 디렉터리 변경 없음, `product_type` 행 추가만)가 PR 기록으로… | 측정 | B | 미정 · 새 상품 유형 추가 리드타임은 셋째 유형(VIP)을 더하는 PR의 첫 커밋부터 데모 배포까지를 잰다. BAT-600은 기본 유형 둘(`MERCH`·`PARKING`)만 만들고(ADR-0300 결정 1)… |
| V-T46 | ① | 상품 유형 스키마와 속성 검증 잡(추천 적용 2026-11-18… | ① 맞는 것은 만들어지고 `schema_version`이 1이다. 유형이 틀리면 422 `product-type-invalid`, 속성이 틀리면 422… | 자동 시험 | B | 시험: services/core-svc/test-int/shop-migration.int.test.ts, services/core-svc/test/shop-product-type.test.ts 외 1곳 |
| V-T46 | ② | 상품 유형 스키마와 속성 검증 잡(추천 적용 2026-11-18… | ② 422이고 행이 그대로다 | 자동 시험 | B | 시험: services/core-svc/test/shop-product.http.test.ts |
| V-T46 | ③ | 상품 유형 스키마와 속성 검증 잡(추천 적용 2026-11-18… | ③ SEV3 경고 한 줄(`kind` hygiene, 상품 ID·유형·판만 싣고 속성 값은 없음)과 게이지… | 자동 시험 | B | 시험: services/core-svc/test-int/shop-attributes-check.int.test.ts |
| V-T27 | — | Outbox 폴링 릴레이 측정(추천 적용 2026-10-28… | 릴레이 지연(행을 넣은 때부터 Kafka 확인까지) p50·p99, 묶음 처리 시간 p99, DB CPU 증가분(릴레이를 끈 실행과의 차이), Outbox 일… | 측정 | B | HOT-480 · Outbox 폴링 릴레이 측정 — F-08-9(2026-11-27, 수동 실행 `2026-11-27-relay-fault-f089`): 무효. `f089_sent` 22,680,000행을 넣었지만… |
| V-T28 | ① | Outbox 릴레이의 순서와 유실(추천 적용 2026-10-28… | ① 전체와 리더가 바뀐 시간의 성능 장부 기록은 wbs 2.12.3 | 측정 | B | HOT-480 · Outbox 릴레이의 순서와 유실 — F-08-9(2026-11-27, 같은 수동 실행): ① 리더 SIGSTOP 20초에 대기 복제가 리더 1·옛 리더 0이 된 것만 확인(부분). ② Kafka… |
| V-T28 | ② | Outbox 릴레이의 순서와 유실(추천 적용 2026-10-28… | ②의 로컬 부분(2026-11-01, openspec 변경 add-maintenance-control-and-consumers): 실제 Kafka 컨테이너를… | 측정 | B | HOT-480 · Outbox 릴레이의 순서와 유실 — F-08-9(2026-11-27, 같은 수동 실행): ① 리더 SIGSTOP 20초에 대기 복제가 리더 1·옛 리더 0이 된 것만 확인(부분). ② Kafka… |
| V-T28 | ③ | Outbox 릴레이의 순서와 유실(추천 적용 2026-10-28… | ③ 전체와 리더가 바뀐 시간의 성능 장부 기록은 wbs 2.12.3 | 측정 | B | HOT-480 · Outbox 릴레이의 순서와 유실 — F-08-9(2026-11-27, 같은 수동 실행): ① 리더 SIGSTOP 20초에 대기 복제가 리더 1·옛 리더 0이 된 것만 확인(부분). ② Kafka… |
| V-T29 | — | 큰 원장 표의 나눠 지우기(추천 적용 2026-10-28… | 걸린 시간, 잠금 대기 p99, WAL 양, 읽기 복제본 지연 최대값, 표·인덱스 크기(지우기 전·뒤·청소 뒤), 주문 생성 p99 변화가 '실측(PC)'으로… | 측정 | B | HOT-460 · 합성 5년치에서 나눠 지우기 |
| V-T30 | ① | 진입 피크와 수집기·로그 표본(추천 적용 2026-10-28… | ① 앞은 판정 전 버림(`..._sampling_trace_dropped_too_early`) 0, 오류 trace 100% 남김, 메모리가 크기 식 안이다… | 측정 | B | 구간 측정 · 부하 시험이 필요하다 |
| V-T30 | ② | 진입 피크와 수집기·로그 표본(추천 적용 2026-10-28… | ② 정상 trace를 남긴 요청은 모두 정상 로그 줄이 있고, 정상 줄 비율이 p ± 통계 오차 안이다 | 자동 시험 | B | 시험: packages/platform/test-int/collector-sampling.int.test.ts |
| V-T30 | ③ | 진입 피크와 수집기·로그 표본(추천 적용 2026-10-28… | ③ gw-queue trace가 0.1% ± 오차로 남고, 고르지 않은 요청의 queue-svc span은 내보내지지 않는다 | 미검증 | B | INF-040 · gw-queue의 Envoy가 trace를 0.1%만 고르고(`samplingFraction`) 고르지 않은 요청의 queue-svc span이 내보내지지 않는지는 게이트웨이와 수집기를 kind에… |
| V-T30 | ④ | 진입 피크와 수집기·로그 표본(추천 적용 2026-10-28… | ④ Loki 거절 0건 | 자동 시험 | B | 시험: packages/platform/test-int/loki-limits.int.test.ts |
| V-T49 | ① | 수집기 2단 설정과 2차 마스킹(추천 적용 2026-11-23… | ① 실제 저장소는 통과하고, 규칙 하나를 깰 때마다 막는다(§1의 항목마다). 설정 파일을 읽지 못하면 통과로 보지 않는다 | 자동 시험 | B | 시험: tools/ci/collector-config.test.mjs |
| V-T49 | ② | 수집기 2단 설정과 2차 마스킹(추천 적용 2026-11-23… | ② 생성 파일이 표시와 다르면 `--check`가 막고, `--write` 뒤 통과한다. 드문 경로 값은 서버 span의 `http.route` 꼴이다 | 자동 시험 | B | 시험: tools/ci/collector-config.test.mjs |
| V-T49 | ③ | 수집기 2단 설정과 2차 마스킹(추천 적용 2026-11-23… | ③ 내보낸 바이트에 넣은 원문 값이 0건이고, 그 자리는 `[REDACTED]`이거나 IP 앞부분이다. 같은 글을 `maskPiiText`에 넣은 결과와… | 자동 시험 | B | 시험: packages/platform/test-int/collector-masking.int.test.ts, packages/platform/test/pii-text.test.ts |
| V-T49 | ④ | 수집기 2단 설정과 2차 마스킹(추천 적용 2026-11-23… | ④ trace마다 모든 span이 한 게이트웨이에만 있고, 두 게이트웨이가 모두 trace를 받았다 | 자동 시험 | B | 시험: packages/platform/test-int/collector-loadbalancing.int.test.ts |
| V-T49 | ⑤ | 수집기 2단 설정과 2차 마스킹(추천 적용 2026-11-23… | ⑤ 남은 trace가 정책에 맞는 것과 정확히 같고, 판정 전 버림은 0이다. SLO 지연을 넘은 요청의 서버 span에만… | 자동 시험 | B | 시험: packages/platform/test-int/collector-tail-sampling.int.test.ts, packages/platform/test/slo-exceeded.test.ts |
| V-T31 | ① | 신뢰 경계의 추적 문맥(추천 적용 2026-10-28, 기술 검토… | ① 서버 trace는 요청마다 새 trace-id이고, 보낸 trace-id·Baggage 값이 어느 span에도 부모·속성으로 남지 않는다. 게이트웨이 수집기… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/local/e2e/gateways.e2e.mjs |
| V-T31 | ② | 신뢰 경계의 추적 문맥(추천 적용 2026-10-28, 기술 검토… | ② 서버 trace는 새 trace-id이고 받은 값은 span 링크로만 남는다 … 의 단위 시험(`telemetry-untrusted.test.ts`, 앱… | 자동 시험 | B | 시험: apps/partner/instrumentation.test.mjs, apps/web/instrumentation.test.mjs 외 6곳 |
| V-T31 | ③ | 신뢰 경계의 추적 문맥(추천 적용 2026-10-28, 기술 검토… | ③ 모든 요청에 `baggage`·`traceparent`·`tracestate`가 없다. 어댑터를 허용 목록 밖에서 기본 HTTP 클라이언트로 바꾼 PR은 이… | 자동 시험 | B | 시험: packages/config/eslint/service-security.test.mjs, packages/platform/test/telemetry.test.ts 외 1곳 |
| V-T32 | ② | 복원 뒤 파기 다시 적용(추천 적용 2026-10-28, 기술 검토… | ② 직후에는 A의 개인정보가 다시 보인다(복원 시점이 파기 전이다). | 자동 시험 | B | 시험: services/ops-svc/test-int/erasure-reapply.int.test.ts |
| V-T32 | ③ | 복원 뒤 파기 다시 적용(추천 적용 2026-10-28, 기술 검토… | ③이 끝나면 A의 개인정보 칸이 다시 파기되고 거래 기록의 분리 보관분만 남는다. … 이 끝나기 전에는 복원한 클러스터를 서비스에 붙이지 않으며, 다시 적용한… | 자동 시험 | B | 시험: services/ops-svc/test-int/erasure-reapply.int.test.ts |
| V-T35 | ① | 티켓 연동 부가 상품(추천 적용 2026-10-28, 기술 검토… | ① 티켓이 있으면 소유권 확인 뒤 결제로 가고, 결제 뒤 주차권이 월렛의 그 티켓 아래에 보인다. 없으면 거절된다. | 자동 시험 | A | 시험: services/core-svc/test/ticket-addon.http.test.ts, services/payment-svc/test-int/merch-path-e2e.int.test.ts 외 2곳 |
| V-T35 | ② | 티켓 연동 부가 상품(추천 적용 2026-10-28, 기술 검토… | ② 산 주문의 결제 금액과 옵션 스냅샷은 바뀌지 않는다. | 자동 시험 | A | 시험: services/core-svc/test-int/shop-order.int.test.ts, services/core-svc/test/ticket-addon.http.test.ts |
| V-T35 | ③ | 티켓 연동 부가 상품(추천 적용 2026-10-28, 기술 검토… | ③ 입장 시작 전에는 공제 없이 전액 환급되고, 뒤에는 취소 버튼이 없고 API도 거절한다(POL-016). 연결: FR-014 | 자동 시험 | A | 시험: services/core-svc/test-int/shop-cancel.int.test.ts |
| V-T36 | — | 알림 규칙: docs/features/notify.md §14의… | — | 없앰 | B | 알림 시험은 notify의 N-T로 옮겼다 |
| V-T37 | ① | 관람 후기 쓰기 자격과 모아 보기(추천 적용 2026-10-28, 기술… | ① 1분 전은 거절되고 1분 뒤는 저장된다. | 자동 시험 | B | 시험: services/ticket-svc/test/ticket-domain.test.ts |
| V-T37 | ② | 관람 후기 쓰기 자격과 모아 보기(추천 적용 2026-10-28, 기술… | ② 둘 다 거절된다. | 자동 시험 | B | 시험: services/ticket-svc/test/ticket-domain.test.ts |
| V-T37 | ③ | 관람 후기 쓰기 자격과 모아 보기(추천 적용 2026-10-28, 기술… | ③ 거절되고, 처음 후기는 고치거나 지울 수 있다. | 자동 시험 | B | 시험: services/core-svc/test/review.http.test.ts |
| V-T37 | ④ | 관람 후기 쓰기 자격과 모아 보기(추천 적용 2026-10-28, 기술… | ④ 목록과 평균 별점·후기 수는 같은 공연의 모든 회차를 모은 값이다. 연결: FR-016 | 자동 시험 | B | 시험: services/core-svc/test/review.http.test.ts |
| V-T38 | ① | 파트너 웹훅 주소 등록(추천 적용 2026-10-28, 기술 검토… | ① 등록이 거부된다(docs/api/guidelines.md §8의 HTTPS 강제와 SSRF 막기). | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts |
| V-T38 | ② | 파트너 웹훅 주소 등록(추천 적용 2026-10-28, 기술 검토… | ② 등록이 거부된다(docs/api/guidelines.md §8의 HTTPS 강제와 SSRF 막기). | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts |
| V-T38 | ③ | 파트너 웹훅 주소 등록(추천 적용 2026-10-28, 기술 검토… | ③ 등록되고 엔드포인트마다 `whsec_` 서명 비밀이 발급된다. | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts |
| V-T38 | ④ | 파트너 웹훅 주소 등록(추천 적용 2026-10-28, 기술 검토… | ④ 바꾸는 동안 24시간 두 서명이 함께 붙는다(ADR-0053). 연결: FR-025 | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts |
| V-T39 | ① | Sentry 수집 설정 잠금이 실제로 먹는지(추천 적용… | ① 수신기가 받은 서버 사건 본문에 사용자 IP·요청 본문·쿠키 값·쿼리 문자열 값이 없고, 사용자 식별값은 `accountRef`뿐이다. 4xx·정상 분기… | 자동 시험 | B | 시험: packages/platform/test/error-reporting.test.ts |
| V-T39 | ② | Sentry 수집 설정 잠금이 실제로 먹는지(추천 적용… | ② 브라우저 사건도 | 자동 시험 | B | 시험: packages/telemetry/test/sentry.test.ts |
| V-T39 | ③ | Sentry 수집 설정 잠금이 실제로 먹는지(추천 적용… | ③ 잠금 파일의 SDK 판을 10.57.0보다 낮추거나 브라우저·서버 판을 다르게 한 PR은 CI 최소 판 검사가 막는다. 정본의 최소 판이나 잠금 파일을 읽지… | 자동 시험 | B | 시험: tools/ci/min-versions.test.mjs |
| V-T47 | ① | 대시보드·Grafana 조직·보존 설정을 코드로 두기(추천 적용… | ① docs/architecture.md §3.1의 업무 서비스마다 대시보드가 하나씩 있고 첫 행이 네 신호다. 서비스가 빠지거나 표에 없는 대시보드가 남으면… | 자동 시험 | B | 시험: tools/ci/changes.test.mjs, tools/local/dashboards.test.mjs |
| V-T47 | ② | 대시보드·Grafana 조직·보존 설정을 코드로 두기(추천 적용… | ② '온세일 공용' 폴더의 온세일 공용 대시보드에 배포·장애 주입·운영 사건 줄(`ops_event`) 주석 셋이 있다 | 자동 시험 | B | 시험: tools/local/dashboards.test.mjs |
| V-T47 | ③ | 대시보드·Grafana 조직·보존 설정을 코드로 두기(추천 적용… | ③ 서비스 대시보드는 CODEOWNERS의 주인 팀 폴더에 있고, 공급자는 화면 고침을 저장하지 않는다 | 자동 시험 | B | 시험: tools/local/dashboards.test.mjs |
| V-T47 | ④ | 대시보드·Grafana 조직·보존 설정을 코드로 두기(추천 적용… | ④ PostgreSQL 쿼리 문장 데이터 소스는 제한 조직에만 있다. 기본 조직의 데이터 소스나 대시보드가 그 uid를 가리키면 검사가 실패한다 | 자동 시험 | B | 시험: tools/ci/observability-config.test.mjs |
| V-T47 | ⑤ | 대시보드·Grafana 조직·보존 설정을 코드로 두기(추천 적용… | ⑤ Mimir 테넌트 `raw`·`agg5m`의 보존이 §9 보존 표의 값과 같고, `agg5m` 원격 쓰기는 5분 집계 기록 규칙(이름 앞머리… | 자동 시험 | B | 시험: tools/ci/observability-config.test.mjs |
| V-T47 | ⑥ | 대시보드·Grafana 조직·보존 설정을 코드로 두기(추천 적용… | ⑥ Grafana API로 본 조직 둘·폴더·대시보드 수가 원천과 같고, 기본 조직에서 PostgreSQL 데이터 소스가 보이지 않는다. Mimir가 테넌트별… | 미검증 | B | INF-040 · 실제 Grafana·Mimir에 올려 조직 둘·폴더·보존·골라 보내기가 먹는지는 kind 클러스터가 있어야 본다(ADR-0332 결정 4·5, kind 보류). 파일끼리 맞는지는 V-T47… |
| V-T48 | ① | 직접 운영 시간 기록(추천 적용 2026-11-23, F-01-1… | ① 실제 파일과 머리 줄만 있는 파일은 0, 틀린 파일은 1이고 틀린 줄 번호와 까닭을 모두 찍는다. 없는 파일과 시간 단가를 §11.5에서 읽지 못한 경우는… | 자동 시험 | B | 시험: tools/perf-ledger/ops-hours.test.mjs |
| V-T48 | ② | 직접 운영 시간 기록(추천 적용 2026-11-23, F-01-1… | ② 부품·활동마다 건수·합계 분·1회 평균 분과, 합계 시간에 §11.5의 시간 단가를 곱한 값을 0.5배·1배·1.5배로 낸다. 기록이 없으면 '기록… | 자동 시험 | B | 시험: tools/perf-ledger/ops-hours.test.mjs |
| V-T50 | ① | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ① Mimir·Loki의 복제 3과 영역 인식, Loki·Tempo 보존이 §9 보존 표와 같다. Tempo 쓰기 큐가 관측 전용 Kafka 변수이고, 서비스… | 자동 시험 | B | 시험: tools/ci/observability-stores.test.mjs |
| V-T50 | ② | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ② 클러스터 Prometheus·Mimir `raw`의 exemplar `traceId` → Tempo, Tempo 서비스 지도 → Mimir `raw`… | 자동 시험 | B | 시험: tools/ci/observability-stores.test.mjs |
| V-T50 | ③ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ③ `traces_service_graph_request_total{client, server}`가 보낸 짝 수와 같고, 연결 지표가 1이며, 다른 짝(보내지… | 자동 시험 | B | 시험: packages/platform/test-int/tempo-service-graph.int.test.ts |
| V-T50 | ④ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ④ Loki 라벨 이름이 `namespace`·`service`·`env`·`cluster` 넷뿐이고, 그 밖의… | 자동 시험 | B | 시험: packages/platform/test-int/loki-labels.int.test.ts |
| V-T50 | ⑤ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ⑤ 노출 지표에 `queryid` 라벨이 있고, 쿼리 문장과 넣은 상수는 0건이며, `queryid` 시계열이 20개를 넘지 않는다 | 자동 시험 | B | 시험: packages/platform/test-int/postgres-exporter.int.test.ts |
| V-T50 | ⑥ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ⑥ YACE가 가져오는 지표가 docs/observability.md §8 지표 출처 표의 것뿐이고, postgres_exporter 인자가 쿼리 문장 끔·상위… | 자동 시험 | B | 시험: tools/ci/observability-stores.test.mjs |
| V-T50 | ⑦ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ⑦ platform 폴더 '관측 파이프라인' 대시보드에 증거 수집기 행(대상·결과별 수집, 경보 고른 결과, 거절 까닭), 수집기 행(판정 전 버림, 보내기… | 자동 시험 | B | 시험: tools/local/observability-dashboard.test.mjs |
| V-T50 | ⑧ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ⑧ 남길 trace(정상 표본에 든 요청, 5xx, SLO 지연 초과)의 지연 히스토그램 점에만 exemplar `traceId`·`spanId`가 붙고… | 자동 시험 | B | 시험: packages/platform/test-int/prometheus-exemplars.int.test.ts, packages/platform/test/exemplar.test.ts |
| V-T50 | ⑨ | 관측 저장소·exporter·신호 연결 설정을 코드로 두기(추천 적용… | ⑨ Loki 라벨 넷의 값이 자원 속성(`k8s.namespace.name`·`service.name`·`deployment.environment`·클러스터… | 자동 시험 | B | 시험: packages/platform/test-int/gateway-loki-labels.int.test.ts, tools/ci/observability-signals.test.mjs |
| V-T53 | ① | 경보 보내는 길(추천 적용 2026-11-23, F-01-6 계획… | ① SEV1은 IRM·Slack에 하나씩, SEV2는 Slack에만, SEV3는 티켓 중계에만 가고, 심각도 없는 경보는 Slack에 간다. 증거 수집기에는… | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-routes.int.test.ts |
| V-T53 | ② | 경보 보내는 길(추천 적용 2026-11-23, F-01-6 계획… | ② 데드맨 수신기에 `Watchdog`이 오고, 그 밖의 받는 곳에는 `Watchdog`이 가지 않는다. 데드맨 수신기에는 `Watchdog` 말고 다른 경보가… | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-deadman.int.test.ts, tools/ci/alertmanager-config.test.mjs |
| V-T53 | ③ | 경보 보내는 길(추천 적용 2026-11-23, F-01-6 계획… | ③ 받는 곳의 주소·토큰이 모두 파일에서 읽히고 설정 파일에 주소·토큰 글이 없다. SEV1·SEV2·SEV3·`Watchdog`마다 경로가 있고 기본 받는… | 자동 시험 | B | 시험: tools/ci/alertmanager-config.test.mjs |
| V-T53 | ④ | 경보 보내는 길(추천 적용 2026-11-23, F-01-6 계획… | ④ 티켓은 하나만 열리고 해제 때 닫힌다. GitHub가 실패하면 중계가 5xx로 답한다 | 자동 시험 | B | 시험: services/alert-issue-relay/test/relay.test.ts |
| V-T53 | ⑤ | 경보 보내는 길(추천 적용 2026-11-23, F-01-6 계획… | ⑤ Slack 수신기와 가짜 GitHub가 받은 원문 바이트에 넣은 값이 하나도 없다 | 자동 시험 | B | 시험: packages/platform/test-int/alertmanager-routes.int.test.ts, services/alert-issue-relay/test/relay.test.ts 외 1곳 |
| V-T53 | ⑥ | 경보 보내는 길(추천 적용 2026-11-23, F-01-6 계획… | ⑥ 둘 다 401이고 GitHub 호출이 없으며, 보안 사건 로그 줄과 거절 지표가 하나씩 오르고 로그 어디에도 보낸 토큰 값이 없다 | 자동 시험 | B | 시험: services/alert-issue-relay/test/relay.test.ts |
| V-T33 | ① | Redis 클라이언트 비교 PoC(추천 적용 2026-10-28, 기술… | ①이 ±10% [가정] 안이면 node-redis로 확정하고, 결과와 판정을 새 ADR과 성능 장부에 남긴다. 2026-11-01… | 측정 | B | 구간 측정 · ADR-0176, 성능 장부 `2026-11-01-vt33` |
| V-T33 | ② | Redis 클라이언트 비교 PoC(추천 적용 2026-10-28, 기술… | ②는 명령 실패 없이 새 토폴로지로 간다. … 에서 ioredis와 같고 … 노드 죽이기에서 가장 낫고 … (`ASK` 오류 약 150건)· … (약 26%… | 측정 | B | 구간 측정 · ADR-0176, 성능 장부 `2026-11-01-vt33` |
| V-T33 | ③ | Redis 클라이언트 비교 PoC(추천 적용 2026-10-28, 기술… | ③은 스크립트를 다시 싣고 한 번에 성공한다. … 에서 ioredis와 같고 | 측정 | B | 구간 측정 · ADR-0176, 성능 장부 `2026-11-01-vt33` |
| V-T33 | ④ | Redis 클라이언트 비교 PoC(추천 적용 2026-10-28, 기술… | ④는 구독이 새 샤드로 이어진다. … 에서 ioredis와 같고 … (약 26% 잃음)에서 더 나쁘다. 셋 모두 규칙을 다 채우지 못해 판정… | 측정 | B | 구간 측정 · ADR-0176, 성능 장부 `2026-11-01-vt33` |
| V-T33 | ⑤ | Redis 클라이언트 비교 PoC(추천 적용 2026-10-28, 기술… | ⑤는 100ms [가정] 안에 실패하고 쌓인 명령이 없다. node-redis가 … 에서 ioredis와 같고 … 노드 죽이기에서 가장 낫고 … 응답 없이… | 측정 | B | 구간 측정 · ADR-0176, 성능 장부 `2026-11-01-vt33` |
| V-T40 | ① | 명세와 시험 모델 잇기(추천 적용 2026-10-28, 기술 검토… | ①는 이름 목록 검사가 PR을 막는다. … 만 남는다. 2026-11-05: `seat`의 이름 목록 검사가 이어져(`specs/specs.json`의… | 자동 시험 | B | 시험: tools/spec-check/spec-check.test.mjs |
| V-T40 | ② | 명세와 시험 모델 잇기(추천 적용 2026-10-28, 기술 검토… | ②는 이름 목록 검사가 PR을 막는다. … 만 남는다. 2026-11-05: `seat`의 이름 목록 검사가 이어져(`specs/specs.json`의… | 자동 시험 | B | 시험: services/admission-ctrl/test-int/queue-model.int.test.ts, services/purchase-svc/test-int/payment-model-spec.int.test… |
| V-T40 | ③ | 명세와 시험 모델 잇기(추천 적용 2026-10-28, 기술 검토… | ③은 기록의 모든 단계가 같은 결과(성공·거절과 불변식)로 끝난다. … 을 건너뛰었다고 표시하고 … 은 2026-11-05 `seat` 기록… | 자동 시험 | B | 시험: services/admission-ctrl/test-int/queue-model.int.test.ts, services/purchase-svc/test-int/payment-model.int.test.ts… |
| V-T40 | ④ | 명세와 시험 모델 잇기(추천 적용 2026-10-28, 기술 검토… | ④는 재생이 처음 어긋나는 단계에서 실패하고 그 단계 번호를 남긴다. Quint 판을 올려 `mbt::` 칸이 없어지면 … 는 판매 커밋의 판 번호 대조를… | 자동 시험 | B | 시험: services/purchase-svc/test-int/saga-db.int.test.ts, services/purchase-svc/test-int/seat-model.int.test.ts |
| V-T41 | ① | 핫패스 HTTP 어댑터와 검사 방식(추천 적용 2026-10-28… | ① 보다 낫지 않으면 ADR-0023을 다시 본다. 표본 묶음의 받기·거르기와 Problem 400 본문이 … 104.3·102.7µs … 2.34·2.74ms… | 측정 | B | 구간 측정 · ADR-0176 결정 4 |
| V-T41 | ② | 핫패스 HTTP 어댑터와 검사 방식(추천 적용 2026-10-28… | ② 보다 요청당 CPU를 5% [가정] 넘게 줄이지 못하면 핫패스도 Zod 파이프 하나로 되돌리고, … 가 … 와 … 90.2·88.7µs …… | 측정 | B | 구간 측정 · ADR-0176 결정 4 |
| V-T41 | ③ | 핫패스 HTTP 어댑터와 검사 방식(추천 적용 2026-10-28… | ③이 … 에서 같은지는 서비스 템플릿 시험(`packages/platform` `request-checks.test.ts`, 좌석 홀드·대기열 진입 계약… | 측정 | B | 구간 측정 · ADR-0176 결정 4 |
| V-T42 | — | 엣지 로그에 쿠키·인증 헤더가 남지 않는지(ADR-0139 결정 8… | WAF 로그 줄의 헤더 목록에서 `Cookie`·`Authorization` 값이 가려져 있고 쿼리 값도 가려져 있다. 가림이 헤더 목록에 먹지 않으면 실패로… | 다른 단계 | B | 구간 5(인프라 구축) · 실제 WAF 로그가 있어야 한다 |
| V-T43 | ① | API 게이트웨이 차단 상한 PoC(docs/architecture.md… | ①에서 503이 0건이다. … 통과(PC에서 고른 동시·연결 128·보류 16에서 3회, 운영 첫 값 2,400·300에서 1회 모두 503 0건·Envoy… | 측정 | B | BAT-056, BAT-058 · 정상 부하 503 0건을 kind에서 스윕으로 잼(2026-11-18, 성능 장부 `2026-11-18-bat056-ma-*`·`-mb-*`). 통과: 고른 동시·연결 128·보류… |
| V-T43 | ② | API 게이트웨이 차단 상한 PoC(docs/architecture.md… | ②에서 상한을 넘은 요청은 3ms 안에 503과 `Retry-After`로 바로 실패한다(빠른 실패). 고른 설정값과 잰 값은 성능 장부에 남긴다… | 측정 | B | BAT-056, BAT-058 · 과부하(진입 지연 500·100·50ms 고정, 각 3회)를 kind에서 잼(2026-11-18, 성능 장부 `2026-11-18-bat056-mc-*`). 통과: 9단계 모두… |
| V-T44 | — | 메시 웨이포인트 지연 PoC(선택, docs/architecture.md… | 웨이포인트 경로의 p99 증가가 2ms [가정] 이하이면 앰비언트를 쓰고, 넘는 서비스만 사이드카로 둔다. 로컬·CI·데모는 메시 없이 돌므로 결과는 운영… | 측정 | B | BAT-056 · 문서 인용: Istio 1.24 공식 성능 문서(https://istio.io/latest/docs/ops/deployment/performance-and-scalability/, 그림… |
| V-T45 | ① | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ①은 사람마다 판정 기록이 시간상 첫 문장 하나이고, 간격 값이 화면 계산과 같으며, 글자 내용이 어떤 출력에도 없다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ② | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ②는 판정용·조정용이 겹치지 않고, 같은 씨앗값이면 뽑힌 기록이 같고, 씨앗값이 다르면 달라진다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ③ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ③은 등록 파일에 zip의 해시, readme 해시, 출처 표시 문구, 씨앗값, 변환 규칙 판, 소금, 사람 목록 해시, 도구 커밋이 있고, 보고서에는 사람… | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ④ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ④은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑤ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑤는 `plan_verdict`가 `PASS`이고 사람 안 상관이 계산되며, 장부에 기준값·가중치·소금의 칸이 없다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑥ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑥은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑦ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑦은 `plan_verdict`가 `REHEARSAL`이다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑧ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑧은 `k6_eval.launch_detection`에 등급·라운드별 탐지율과 Wilson 95% 구간이 남고 합격 칸이 없으며, 세션 수가 다르면 거부한다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑨ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑨는 빈 값을 0으로 바꾸지 않고 세어 1% 이하면 `PASS`, 넘으면 `UNMEASURABLE`이다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑩ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑩은 점수가 있어도 값 없음으로 세어 `UNMEASURABLE`이다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑪ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑪은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑫ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑫는 `sessions`·`verify`가 거부하고, 원본과 맞으면 `verify OK`다. 결과는 `verify-result.json`에 성공·실패와 원본… | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑬ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑬은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑭ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑭는 그 행을 버리고 수를 보고서에 적는다. | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑮ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑮는 `UNMEASURABLE`이고 그 값 위의 점수는 거부한다 | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑯ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑯은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑰ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑰은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
| V-T45 | ⑱ | 사람 쪽 측정 자료 도구(ADR-0174 결정 2·4·5·7, 추천… | ⑱은 아무것도 쓰지 않고 추적 출력 없이 거부한다(길이 상한을 넘는 행은 버린다). | 자동 시험 | B | 시험: tools/perf-ledger/human-data.test.mjs |
