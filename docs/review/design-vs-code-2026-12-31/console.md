# 운영 콘솔과 분석: 설계와 코드 최종 대조 (2026-12-31)

**결론**

1. 남은 차이는 **18건**이다: 높음 0, 중간 6, 낮음 12. 앞선 35건은 닫힘 19, 일부 5, 그대로 9, 문서를 고쳐 맞춤 2다.
2. 가장 중요한 것 ① 감사 화면 [모든 기록]이 **총괄 책임자가 한 오픈 미루기·규모 올리기를 '시스템'이 한 일로 보인다**(RC-01, 새로 찾음).
3. ② 스트림 작업자 넷과 이슈 중계의 **배포 정의가 여전히 없다**(RC-02). ③ 감사 확인과 차단 만료 작업 셋의 **일정도 없다**(RC-03). 계획서 §4는 둘 다 설정 파일까지 이번에 만든다고 적었는데 파일도, 쿠버네티스 목록의 줄도 없다.
4. 사후분석, 인시던트, 분석 도우미, 숫자 맞추기, 오픈 미루기, 명령 효과, 묶어 답하기, 결제 도구는 서버·화면·게이트웨이가 이어져 있다. 돈 계산이 틀린 곳은 찾지 못했다.
5. 코드와 문서만 읽었다. 시험, 서버, 데이터베이스는 돌리지 않았다.

본 것: 커밋 4f4adf881. 줄 번호는 이 커밋 기준이다. `ops-svc/…`는 `services/ops-svc/src/…`, `console/…`는 `apps/console-host/src/…`이고 CT는 `docs/features/control-tower.md`다. 앞선 표의 C-02~C-04는 '높음'이었다. 이번 지시의 기준(돈·권리·개인정보·판매나 입장이 멈춤)으로 다시 매겨 '중간'으로 적었다. 차이가 줄어서 내린 것이 아니다.

## 표 1. 남은 차이

| 번호 | 심각도 | 설계가 말하는 것 | 코드가 하는 것 | 사용자에게 생기는 일 | 고치는 방법과 크기 |
| --- | --- | --- | --- | --- | --- |
| RC-01 (새로) | 중간 | 감사 원장 목록은 '누가, 언제, 무엇을'을 보이고 사람으로 거를 수 있다(ADR-0679 '감사 원장' 1·2). 오픈 미루기는 총괄 책임자 한 사람이 하고 감사 로그에 남는다(ADR-0706 결정 1) | 다른 서비스가 보낸 기록을 받을 때 `actorRef`를 시스템 값으로, `actorRole`을 `system`으로 덮어 적는다(ops-svc/modules/audit/audit-intake.ts:166). 목록은 행위자 칸 가운데 `actorRef`를 가장 먼저 읽는다(audit-ledger.ts:38·105, DB 조회 151). 진짜 사람은 `actorAccountId`에 있지만 쓰이지 않는다. 오픈 미루기·규모 올리기·추가 오픈·판매자 정보 변경 결정·정산 계좌 변경이 모두 해당한다. 오픈 미루기·규모 올리기·추가 오픈·인시던트 선언은 이름표도 없어(console/pages/audit/model/ledger.ts:20·147) '그 밖 기록'으로만 보인다 | 누가 오픈을 미뤘는지 감사 화면에서 '시스템'으로 보이고, 그 사람으로 거르면 빠진다. 원문을 내보내야 사람을 알 수 있다 | 목록이 `actorAccountId`를 `actorRef`보다 먼저 읽게 하고 역할도 `role`에서 읽는다(메모리와 DB 둘 다). 이미 쌓인 기록도 바로 고쳐 보인다. 이름표 넷을 더한다. 작음 |
| RC-02 (C-04) | 중간 | 스트림 작업자는 저마다 배포 단위가 있다(docs/infra.md, docs/devops.md §5). 계획서 §4 끝은 '설정 파일과 정적 검사까지 이번에 만든다' | `deploy/workloads/`에 `ops-rt`·`analytics-ingest`·`inv-ingest`·`trust-reassess`·`alert-issue-relay`가 없다. Kafka 권한과 네트워크 허용만 있다. ops-svc 값 파일(deploy/workloads/ops-svc/values.yaml)에도 리포트 버킷 `PEAKET_ANALYTICS_REPORT_BUCKET`, 실시간 표 주소 `PEAKET_RT_CLICKHOUSE_URL`, 조사 저장소 주소와 계산기 경로가 이름조차 없다 | 이대로 배포하면 판매 중 탭의 잔여석, 공연 리포트, 부정 거래 조사, 규칙 돌려 보기, 대기 중 재평가가 돌지 않는다. 리포트 경로는 503이다(ops-svc/modules/reports/wiring.ts) | 값 파일 다섯과 ops-svc 환경 값 이름, '배포 정의 없는 작업자'를 잡는 정적 검사. 미룬다면 쿠버네티스 목록에 줄을 더한다. 중간 |
| RC-03 (C-03) | 중간 | 감사 체인은 1시간마다 확인하고 공개 확인 지점은 날마다 낸다(CT:246). 만료된 대역 차단은 작업이 거둔다(docs/devops.md:526) | 작업 코드와 실행 명령은 있으나(ops-svc/jobs/audit-anchor.ts, verify-audit-chain.ts, waf-block-expirer.ts) `deploy/jobs/`에 일정이 없다. BUILD_ORDER 766줄은 끝난 일로 적는다 | 감사 기록이 바뀌어도 저절로 알지 못하고 검증 묶음을 낼 수 없다. 만료된 차단이 저절로 풀리지 않는다 | CronJob 셋(멈춤 상태)과 정적 검사. 작음 |
| RC-04 (C-02) | 중간 | 명령 4는 대역을 막고 명령 6은 대기 상태 사본 고정과 매진 정적 응답을 켠다(CT §3·§5) | local·ci만 메모리 가짜로 잇는다(ops-svc/main.ts:205). 그 밖의 환경에서는 `target-not-wired`로 실패한다 | 운영에서 공격 대역을 콘솔로 막지 못한다. 실패는 화면에 보인다 | AWS가 있어야 한다. 계획서 §6에서 이번에 하지 않기로 했다. 중간 |
| RC-05 (C-27) | 중간 | ops-svc는 차단 목록과 CDN 전환만 바꿀 수 있는 권한을 갖는다(CT §3, C-T58) | `infra/`에 그 권한 정책이 없다(`wafv2:UpdateIPSet`·`UpdateDistribution` 0건) | RC-04를 이을 때 넓은 권한을 주기 쉽다 | 계획서 §4 끝은 설정 파일까지 이번에 만든다고 적었다. 정책 파일과 정적 검사. 작음 |
| RC-06 (C-26) | 중간 | 28일 예산을 다 쓰면 배포 잠금이 걸리고, 회복하면 풀린다(CT:544 C-T44 ④, d5:3411) | `services/freeze-calendar/src`는 28일 값을 보지 않는다. 경보만 있다. 정본에 '아직 없음'도 적지 않았다 | 예산을 다 쓴 뒤에도 배포가 나간다. 정본을 읽은 사람은 잠긴다고 믿는다 | 동결 달력에 28일 값을 더한다(중간). 그 전에는 CT와 d5에 아직 없다고 적는다(작음) |
| RC-07 (새로) | 낮음 | 선언 기준에 든 명령은 빠뜨리지 않고 할 일로 보인다(ADR-0704 결정 1). 운영 명령은 회차마다 센다(ADR-0703 결정 8) | 회차를 여럿 고른 명령은 첫 회차만 `event_id`에 적는다(ops-svc/modules/commands/application/create-command.ts:52). 인시던트 할 일·시간순 기록(incidents/adapters/db/drizzle-incident-commands.ts:38)과 수집 파일(ops-records/adapters/drizzle-ops-record-source.ts:27)은 그 칸만 본다 | 둘째 회차부터는 판매 일시정지가 할 일에도, 리포트 시간순 기록과 명령 수에도 나오지 않는다. 지금 콘솔은 회차 하나씩만 보내므로 API로 여럿을 보낼 때만 생긴다 | 읽는 세 곳이 `params.eventIds`도 보게 한다. 작음 |
| RC-08 (새로) | 낮음 | 사람이 안 때보다 앞서 SEV1·SEV2 경보가 울렸으면 탐지 경로는 '경보'다(ADR-0704 결정 4). 초안에 첫 경보와 시간순 기록을 싣는다 | Alertmanager가 보낸 경보 표(`ops_alert_record`)만 읽는다(incidents/adapters/recorded-alerts.ts, alerts/adapters/db/drizzle-alert-record-store.ts:130). ops-svc와 다른 서비스가 직접 여는 경보 표(`ops_alert`: 차단이 사람을 막음, 회차 환불 자동 정지, 스캐너 신선도 등)는 보지 않는다. 경보 패널은 두 표를 합쳐 보인다 | 그런 경보가 먼저 울린 일도 '사람이 먼저 알아챔'으로 남고 초안에 "울린 경보가 없습니다"가 나올 수 있다 | 시간순 읽기가 두 표를 합치게 한다. 작음 |
| RC-09 (새로) | 낮음 | 자기가 물은 답은 묻기 전에 정답을 적은 것만 맞고 틀림을 정할 수 있다(ADR-0714 결정 6) | 물은 사람이 확인 담당자이고 다른 담당자가 뒤에 정답을 적으면, 물은 사람도 맞고 틀림을 정할 수 있다. `expectedBy`와 적은 때를 보지 않는다(analysis-assistant/application/reviews.ts:31) | 담당자가 둘일 때만 생긴다. 시범에서 정식으로 넘어가는 기준 50개에 자기 확인이 섞일 수 있다 | 내 질문이면 물은 때와 같은 때에 적은 정답만 인정한다. 작음 |
| RC-10 (새로) | 낮음 | 원천이 없는 것과 0을 가른다(ADR-0703 결정 2) | 추가 검증 이의 세 줄은 원천이 늘 있다고 적고(data/models/gold/fct_event_count.sql:138), 리포트도 원천 여부를 보지 않는다(reports/domain/report-sections.ts:216). 그 원천인 `ops-record-export`는 배포에서 멈춤 상태다 | 내보내기가 돌지 않은 회차도 '접수 0 · 결론 0 · 인정 0'으로 보인다. 명령 수(지표 24)도 같다 | 명령·이의 파일이 실렸는지로 원천을 가르고, 모르면 '아직 셀 수 없습니다'로 보인다. 작음 |
| RC-11 (C-01의 나머지) | 낮음 | T-30분 점검의 권고 항목에 수요 예측이 있다(CT §2, ADR-0371 결정 2) | 점검은 기록 규칙 `peaket:readiness:demand_forecast`를 읽지만(readiness/domain/readiness.ts:94) 값을 내는 곳이 배포에도 로컬에도 없다. ADR-0677에도 이 항목 이야기가 없다 | 늘 '확인할 수 없음'이다. 권고라서 판정은 막지 않는다 | 예측 상단과 규모 등급을 견준 값을 내거나 항목을 뺀다. 작음 |
| RC-12 (C-19의 나머지) | 낮음 | 기기의 배정 파트너 변경, 퇴역, 등록·폐기 이력(docs/planning/04:562 ③⑤⑥) | 셋 다 경로가 없다(계약은 등록·폐기·코드 셋). 그런데 거르기에는 '퇴역'이 있다(console/pages/scanner-devices/ui/DeviceFilter.tsx:39). d5 §1.6 22번은 배정 변경과 퇴역을 뒤 단계로 적어 04와 다르다 | '퇴역'을 고르면 늘 비어 있다. 파트너가 바뀌면 폐기하고 새로 등록한다 | 거르기에서 '퇴역'을 빼고 04를 d5에 맞춘다(작음). 이력은 [모든 기록]의 '스캐너 기기 관리'로 갈음할지 정한다 |
| RC-13 (C-25의 나머지) | 낮음 | 지표 20 CS 건수, 여정 목표, 1,000장당 비용(analytics §6.3) | 명령과 추가 검증 이의는 실린다. CS 건수는 회차를 몰라 '원천 없음'이고(ADR-0703 결정 9), 목표와 비용도 비어 있다. 화면은 까닭을 적는다 | 회차마다 CS가 얼마나 몰렸는지 견줄 수 없다 | 서비스 넷의 건 요청에 회차를 싣는다(중간). 비용은 AWS가 있어야 한다 |
| RC-14 (C-31) | 낮음 | 망 번호(ASN) 분류표를 S3에서 1시간마다 읽는다(bot-defense, B-T7 ①) | 파일로만 받고, 없으면 모두 '그 밖'으로 본다(services/trust-svc/src/main.ts:145~150) | 데이터센터 접속을 망 분류로 가려내지 못한다 | S3 읽기와 표를 만드는 작업. 중간 |
| RC-15 (C-32) | 낮음 | 얼린 골드를 회차마다 파일로 보관한다(analytics:1121, A-T19) | 쓰는 코드가 없고 권한만 있다 | 2년이 지나면 옛 회차의 집계가 사라진다 | 흉내 S3로 만들 수 있다. 첫 회차 13개월 전까지. 중간 |
| RC-16 (C-30) | 낮음 | 데모 승인자·데모 막대(C-T47 ②③⑤) | 없다 | 면접 데모에서만 필요하다 | 계획서 §6에서 미뤘다. 중간 |
| RC-17 (C-33) | 낮음 | 시험 장부는 코드의 지금을 적는다 | `docs/review/ledger-notes.md:562~571`과 `docs/review/ledger/control-tower.md:27·67·68·104`가 이번에 만든 C-T10 ①·C-T33·C-T34·C-T52·C-T68 ③을 아직 '기능이 없다'고 적는다. C-T11·C-T30 ②·C-T63 ①과 정리 목록의 F-04-12·13 줄도 그대로다 | 남은 일을 셀 때 끝난 일을 다시 센다 | 관제 줄만이라도 다시 맞춘다. 중간 |
| RC-18 (새로) | 낮음 | 좌석 리플레이와 조사 원천 파일은 없앴다(ADR-0666 결정 1) | 위협 모델이 아직 리플레이 파일과 리플레이 질의를 막는 방법을 적는다(docs/security/threat-model.md:184·187). docs/data.md:1143도 좌석을 잡은 시각의 쓰임에 리플레이를 든다 | 보안 검토자가 없는 경로를 찾는다 | 문장 셋을 고친다. 작음 |

## 표 2. 앞선 항목의 지금

| 번호 | 지금 | 근거 |
| --- | --- | --- |
| C-01 | 일부만 | 필수 항목 여섯의 원천이 생겼다: deploy/platform/observability/rules/readiness.yaml, prometheus/scrape-exporters.yaml. 로컬은 실제로 재서 낸다(tools/local/dev-readiness.mjs, dev-stack.mjs:1614). 클라우드 넷은 AWS를 기다리며 쿠버네티스 목록에 있다. 수요 예측은 RC-11 |
| C-02 | 그대로 | ops-svc/main.ts:205, RC-04 |
| C-03 | 그대로 | deploy/jobs/에 파일 없음, RC-03 |
| C-04 | 그대로 | deploy/workloads/에 폴더 없음, RC-02 |
| C-05 | 닫힘 | services/core-svc/src/modules/review/adapters/review-notifier.ts:50이 신고한 사람의 알림을 접수한다 |
| C-06 | 닫힘 | ops-svc/modules/incidents/ 전체, migrations/0151, 경보 보내기 main.ts:675, 화면 console/pages/dashboard/ui/live/incident/. 나머지는 RC-07·RC-08 |
| C-07 | 닫힘 | deploy/platform/observability/alerts/onsale-budget.yaml:17, console/pages/dashboard/ui/live/LiveDashboard.tsx:69 |
| C-08 | 닫힘 | ops-svc/modules/commands/application/watch-command-effects.ts, 30초 정비가 부른다(inbound/command-maintenance.job.ts:60), 화면 CommandStrips.tsx |
| C-09 | 닫힘 | 단계·분 흐름·판매 곡선·경합·결제·공정·환불이 화면(ui/live/report/)과 Markdown(reports/domain/report-section-markdown.ts)에 있다. 여정 목표와 비용은 까닭을 적는다 |
| C-10 | 닫힘 | FairnessSection.tsx, TimelineSection.tsx. 놓친 봇 비율은 판을 만들 때 더한다(reports/application/generate-event-reports.ts) |
| C-11 | 닫힘 | data/models/metrics/close_reconciliation.sql, console/pages/dashboard/model/report-sections.ts:130 |
| C-12 | 닫힘 | ops-svc/modules/commands/domain/command-params.ts:103. 받는 쪽 purchase-svc relay.ts:88·start.ts:576, core-svc main.ts:705·720. 추천·찜은 ADR-0676이 뺐다 |
| C-13 | 닫힘 | purchase-svc OrderTrailService → ops-svc/modules/order-trails, 감사 화면 [주문 이력] 탭(ConnectedPage.tsx:38) |
| C-14 | 일부만 | [모든 기록] 탭과 기간 내보내기가 생겼다(audit/inbound/audit-records.controller.ts). 런북 명령줄 기록은 ADR-0679가 한계로 적었다. 행위자가 틀리는 것은 RC-01 |
| C-15 | 닫힘 | console/pages/partners/ui/KopisReportsTab.tsx, SaleReviewHistory.tsx |
| C-16 | 닫힘 | openapi:10811·10832, console/pages/cs-inbox/ui/BookingRestrictionsPanel.tsx |
| C-17 | 닫힘 | openapi:10013, console/pages/settlements/ui/ConnectedPage.tsx:130 |
| C-18 | 닫힘 | openapi:10861, ops-svc/modules/compliance/domain/provision-statistics.ts, 화면 ProvisionStatistics.tsx |
| C-19 | 일부만 | 되찾은 기기 다시 등록은 됐다(ADR-0687). 나머지는 RC-12 |
| C-20 | 닫힘 | ops-svc/modules/realtime-table/application/rt-widget-source.ts:45, console RtSalesWidget.tsx:77·98 |
| C-21 | 일부만 | 영향 다섯 칸을 지표로 채운다(commands/domain/stop-impact.ts, adapters/prometheus-command-metrics.ts). 막은 홀드·막은 결제·대기 인원은 ADR-0678 결정 3이 셀 수 없다고 적었다(표 1에 세지 않음) |
| C-22 | 문서를 고쳐 맞춤 | ADR-0678 결정 4. 승인자가 볼 것을 console/entities/command/ui/DryRunPanel.tsx:32가 적는다 |
| C-23 | 닫힘 | 저절로 멈추지 않기로 정했고(ADR-0677 결정 3), 판정 뒤 멈춤과 공지를 한 번에 보낸다(dashboard/model/use-entry-hold.ts, ReadinessPanel.tsx:56) |
| C-24 | 닫힘 | investigations/application/fraud-approval-closing.ts:132, adapters/ops-fraud-alerts.ts:46 |
| C-25 | 일부만 | 명령과 이의가 실린다(ops-svc/jobs/ops-record-export.ts, data/clickhouse/bronze/0005). 나머지는 RC-13 |
| C-26 | 그대로 | RC-06 |
| C-27 | 그대로 | RC-05 |
| C-28 | 문서를 고쳐 맞춤 | 지문 목록 대신 저절로 숨긴 글의 수를 보인다(ADR-0679, console/pages/compliance/ui/connected/NoticePanel.tsx:100) |
| C-29 | 닫힘 | 메뉴 배지(console/app/layout/ConsoleLayout.tsx:229·318), 정산 보류 수(sale-review/ui/SuspensionBanners.tsx:18). 뺀 것 셋은 ADR-0679. [입력 요청 다시 보내기]는 화면 정본(d5)에서 찾지 못했고 자동 재발송이 있다 |
| C-30 | 그대로 | RC-16 |
| C-31 | 그대로 | RC-14 |
| C-32 | 그대로 | RC-15 |
| C-33 | 그대로 | RC-17. 이번 묶음으로 더 벌어졌다 |
| C-34 | 닫힘 | CT:249~250, docs/planning/03-policies-glossary.md:1211. 다른 문서에 남은 것은 RC-18 |
| C-35 | 닫힘 | console/entities/fraud-case/fixtures.ts:159, commands/adapters/unavailable-dry-run-source.ts:1 |

앞선 표 §3(F-04-24~32)도 다시 보았다. `apps/forensics`는 저장소 추적 파일이 0개이고(이 PC에는 옛 `dist`·`node_modules`만 남았다), 연구 내보내기 코드와 CronJob도 없다. F-04-25~32는 모두 코드가 있다.

## 규칙마다 견준 새 기능

| 결정 | 본 것과 결과 |
| --- | --- |
| 0666·0700 | 줄이기의 차례(해시 확인 → 옮기기 → 수 견주기 → 줄인 해시 → 파기 기록 → 지우기), 읽는 자격과 지우는 자격 나누기, 7일 전 안내가 맞다(services/inv-ingest/src/reduce.ts, source-expiry-notice.ts) |
| 0701 | 지문 견주기, 계정으로 차이 가르기, 한 번에 하나, 25분, 목록 90일, 출처 표시(작업대와 승인 요약), 끄는 설정이 맞다 |
| 0702 | 여정으로 잇기, 고정한 때까지만 읽기, <빠름>·<같은 때>, 하나씩 펼치기와 접속기록이 맞다 |
| 0703 | RC-07·RC-10을 빼고 맞다 |
| 0704 | RC-07·RC-08을 빼고 맞다. 경보 이름은 증거 수집기·Alertmanager 경로와 같다 |
| 0669·0714~0716 | 숨기는 화면, 여는 조건, 사용료 상한 둘, 하루 50번, 90일 뒤 지우기, 감사에 글 대신 지문, 등급 합계 견주기, 주소 못 박기가 맞다. RC-09만 다르다 |
| 0670 | 매표소 판매 칸, `REFUND_COMPLETED` 두 길(보통 환불과 운영 도구), 상점마다 고른 뒤 더하기, 환불 경로 다섯이 맞다 |
| 0706 | 1분 전 닫기, 10분 뒤·5분 단위, 선예매 확인, 닿지 못하면 503, 같은 시각 다시 누르기, 알림, 단추가 맞다. 감사 표시는 RC-01 |
| 0678 | 재는 값 셋, 기준 둘, 예산 안내와 자동화 정지 때 숨기기가 맞다 |
| 0709 | 시각 규칙, 네 언어 문장, 묶어 답하기 50건, 유형 빼기, 건마다 멱등과 감사가 맞다 |
| 0690 | 거절마다 CS 건 하나, 새 시도 번호, 세 번까지, 두 도구의 매표소 길, 경보 넷이 맞다 |

## 표 3. 확인 못 한 것

| 무엇 | 왜 |
| --- | --- |
| 화면을 눌러 본 결과, 실제 데이터베이스와 ClickHouse에서 질의가 도는지 | 시험과 서버를 돌리지 않았다. docs/review/docker-checklist.md에 이 기능들의 열린 줄이 있다(137·151·157·158·161·166·167줄 등) |
| 분석 도우미가 실제 AI로 얼마나 맞히는지, ClickHouse 26.8에서 SQL 검사가 읽는 글이 같은지 | 접속 키와 그 판이 없다 |
| 도우미 SQL 검사기의 빈틈 | `sql-check.ts`·`explain-tree.ts`·`sql-conditions.ts`는 부르는 자리만 보고 안쪽 규칙을 하나씩 견주지 않았다 |
| trust-svc·trust-reassess·ops-rt의 안쪽 규칙 | 앞선 항목에 걸린 자리와 지표 이름만 보았다. 전체를 다시 견주지 않았다 |
| 운영 지표 이름(MSK, cert-manager, Alertmanager의 `receiver_name`) | 실제 클러스터가 있어야 한다. 쿠버네티스 목록에 있다 |
| 정리 목록 여섯 파일의 열린 줄 전부 | 관제와 닿는 몇 줄만 보았다 |
| 문구가 화면 정본과 글자까지 같은지, 휴대폰·태블릿 배치 | 화면을 켜지 않았다 |
