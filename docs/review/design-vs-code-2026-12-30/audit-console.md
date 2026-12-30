# 운영(관제) 콘솔: 설계와 구현 대조 (2026-12-30)

- **본 것**: 화면·서버 코드는 `D:\ticketpass-server`(develop 64dc28e3a), 웨어하우스·분석·ADR 0663~0670은 작업 폴더(5972a567b + 미커밋). 문서 줄 번호는 작업 폴더 기준이다.
- **방법**: 정본(04 §3.3, d5 §7, control-tower, analytics §8, 장부 `ledger-notes.md`)이 약속한 것을 코드와 견줬다. 계약(openapi) `/v1/ops` 작업 238개를 서버 라우트·콘솔 호출과 스크립트로 대조했다. 시험과 서버는 돌리지 않았다(코드를 읽은 결과다).
- **읽는 법**: 코드 자리의 `ops-svc/…`는 `services/ops-svc/src/…`, `console/…`는 `apps/console-host/src/…`다. d5는 `docs/design/d5-screen-blueprint.md`, CT는 `docs/features/control-tower.md`다.
- **세지 않은 것**: 문서가 '일부러 안 함'이라 적은 것(자동 조치 일곱만 싣기 ADR-0653 등). F-04-24~32는 §3에 따로 적었다.

## 1. 다른 점

### 높음 (돈·보안·개인정보·운영 불가)

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 고칠 크기 | 외부 계정·AWS·계약 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-01 | T-30분 점검이 **어느 환경에서도 Go가 되지 않는다.** 필수 항목의 '확인할 수 없음'은 실패로 세는데 값을 내는 곳이 없다. 기록 규칙은 `freeze_window`·`deployments` 둘뿐이다. `identity-providers`·`oncall-test`·`credentials`는 규칙이 없고, `datastores`가 읽는 `redis_up`과 `synthetic`이 읽는 `probe_success`를 내는 내보내기가 배포에도 로컬 Prometheus에도 없다. 클라우드 넷(프리워밍·CDN 한도·교차 리전 백업·관리형 유지보수)도 운영에서는 규칙이 없어 실패다. BUILD_ORDER F-03-3은 완료다 | CT:60, CT:66, docs/observability.md:656, ADR-0371 결정 2 | ops-svc/modules/readiness/adapters/prometheus-readiness-probe.ts:93~96, domain/readiness.ts:115, deploy/platform/observability/rules/freeze.yaml:22·25, exporters/(redis·blackbox 없음), tools/local/dev-prometheus.mjs:19(서비스만 긁음) | 덜 만듦 | 높음 | 중간 | 로컬에서 되는 여섯은 필요 없음. 클라우드 넷은 AWS | 저장소 상태·합성 점검·제공자·온콜 시험·인증서·수요 예측의 원천을 먼저 만든다. 로컬에서 Go까지 가는 것을 끝난 기준으로 둔다 |
| C-02 | 명령 4(ASN·IP 차단)와 명령 6의 CDN 갈래 둘(사본 고정, 매진 정적 응답)은 local·ci의 메모리 가짜만 있다. 그 밖의 환경에서는 늘 `target-not-wired` 실패다 | CT:175, d5:3380 §7.3 표 4·6 | ops-svc/main.ts:192~200, main.ts:593, modules/commands/adapters/memory-waf-blocks.ts·memory-cdn-edge-settings.ts | 덜 만듦(문서가 T4로 미룸, 05-portfolio-scope.md:110) | 높음(공격 때 막을 손잡이가 없다) | 중간 | AWS | 계정 없이 할 몫(실제 어댑터 + 흉내 서버 시험 + IAM 정책 C-27)은 지금, 실제 호출은 배포 단계에서 한다 |
| C-03 | 만들어 둔 감사·차단 작업 셋을 **돌리는 일정이 없다.** `audit-anchor`(공개 체크포인트), `verify-audit-chain`(1시간마다 체인 검증), `waf-block-expirer`(만료 차단 거두기). 그대로 배포하면 SCR-031은 늘 '체크포인트 없음'이고 검증 묶음을 낼 수 없으며, 감사 체인이 깨져도 모른다. BUILD_ORDER OPS-290은 `waf-block-expirer` CronJob을 끝난 일로 적었다 | CT:213, CT:245~246, docs/devops.md:525, docs/infra.md:136 | deploy/jobs/(파일 없음, `git grep`으로 0건), ops-svc/jobs/audit-anchor.ts·verify-audit-chain.ts·waf-block-expirer.ts, 로컬 dev-stack.mjs에도 없음 | 덜 만듦 | 높음 | 작음 | 매니페스트는 필요 없음. 서명 키·공개 버킷은 AWS | CronJob 셋을 더하고, 로컬 서버에는 `audit-anchor`를 한 번 돌리는 명령을 둔다. '일정 없는 작업'을 잡는 정적 검사도 더한다 |
| C-04 | 스트림 작업자의 **배포 정의가 없다**: `ops-rt`(판매 중 탭의 잔여석), `analytics-ingest`(리포트 원천), `inv-ingest`(조사 기록), `trust-reassess`(대기 중 재평가), 그리고 `alert-issue-relay`. Kafka 권한과 네임스페이스만 있다. 로컬에서는 `ops-rt`만(작업 폴더는 `analytics-ingest`까지) 켠다 | docs/infra.md:330, docs/devops.md:456~465 | deploy/workloads/(폴더 없음), deploy/data/peaket-data.yaml:634(Kafka 사용자만), tools/local/dev-stack.mjs:1502 | 덜 만듦 | 높음 | 중간 | 매니페스트는 필요 없음. 실제 배포는 AWS | 쿠버네티스 단계 앞에 값 파일 다섯을 만들고 kind에서 뜨는지 본다. 로컬 서버에는 `inv-ingest`를 더할지 함께 정한다 |
| C-05 | 후기 신고의 **결과를 신고한 사람에게 보내지 않는다.** 서버는 로그 한 줄만 남긴다. 그런데 화면은 "신고한 사람에게 결과를 알립니다"라고 적는다. 권리 침해 삭제 요청은 신청인에게 알리는 것이 법정 의무다(정본이 정보통신망법 §44의2②를 근거로 든다) | d5 §7.6 표 '게시물 신고'·'권리 침해 삭제 요청', transfer-refund.md:646(R-T28 ④), ledger-notes.md:586 | services/core-svc/src/modules/review/adapters/review-notifier.ts:15, console/pages/cs-inbox/ui/ReportedReviewPanel.tsx:15 | 덜 만듦(화면 글은 거짓) | 높음(법정 통지) | 작음 | 필요 없음(로컬 알림 길 있음) | 글쓴이 알림(ADR-0548)과 같은 길로 신고자 알림을 잇는다. 그 전에는 화면 글을 뺀다 |

### 중간

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 고칠 크기 | 외부 계정·AWS·계약 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-06 | 인시던트 선언과 포스트모템 초안이 통째로 없다. 선언 할 일, 탐지 경로, 온세일 뒤 Markdown 초안(원인 유형·쓴 손잡이·후속 조치)이 없고 계약에도 경로가 없다. 증거 수집기는 `IncidentDeclared` 경보를 기다리는데 보내는 쪽이 없다. 맡은 기능 행도 없다 | CT:251, CT:531(C-T34), d5:3256, docs/observability.md:459 | 견본 보드 말고는 0건(`git grep 포스트모템`). services/evidence-collector/src/modules/collector/domain/alert.ts:16, docs/lanes/coord.md:168 | 덜 만듦 | 중간 | 큼 | 필요 없음 | 새 묶음으로 만든다. 작게는 '명령 3 실행 → 선언 할 일 → 명령·경보 시간선이 채워진 초안 내려받기'까지 |
| C-07 | 에러 버짓을 다 썼을 때 Degraded 후보를 추천하는 창과 경보가 없다. 그런데 명령 11 화면은 "Degraded 후보 추천이 멈춘다"고 적어, 없는 기능을 멈춘다고 말한다 | d5:3246, 04-ia-flows-screens.md:552 ⑬, CT:549(C-T52) | console/pages/commands/ui/connected/CommandFields.tsx:228, AutomationStopSheet.tsx(글만). 추천 코드 0건 | 덜 만듦 | 중간 | 중간 | 필요 없음 | 예산 100% 경보와 '명령 6 열기' 안내까지 만든다. 안 만들면 화면 글과 정본에서 뺀다 |
| C-08 | 명령 4·5의 효과 줄(차단 비율·추가 검증 통과율·이의 수)이 **절대 그려지지 않는다.** 화면이 앞뒤 값을 넘기지 않아 늘 '원천 없음'이 되고, 그러면 줄을 숨긴다. 통과율이 떨어지면 울릴 SEV2 규칙도 없다. 정작 원천 지표(`trust_verdicts_total` 등)는 이미 있다 | d5:3389, CT:530(C-T33), ADR-0069 | console/pages/commands/ui/CommandStrips.tsx:11, model/command-effects.ts:29. 서버 쪽 값 0건 | 덜 만듦 | 중간(사람을 막고 있어도 모른다) | 중간 | 필요 없음 | 명령 상세에 앞 5분·뒤 값을 싣고 경보 하나를 더한다 |
| C-09 | 공연 리포트의 본문 11절 가운데 판정 표·지표 카드·데이터 품질·지난 결정만 있다. 판매 곡선, 퍼널, 좌석 경합, 결제 실패·결제사별, 공정, SLO, 돈의 그림이 화면에도 내려받는 Markdown에도 없다. 판매 곡선용 뷰(`mtr_sales_curve`·`mtr_baseline_band`·`mtr_tier_sold_out`)는 있는데 아무도 읽지 않는다. F-04-25는 이 가운데 4·5·7절의 수만 다룬다 | docs/features/analytics.md §8.2, d5:3255 | console/pages/dashboard/ui/live/report/ReportTab.tsx, ops-svc/modules/reports/domain/report.ts:315, data/models/metrics/mtr_sales_curve.sql | 덜 만듦(남은 절을 맡은 묶음이 없음: 기획 빈틈) | 중간 | 큼 | 필요 없음 | F-04-25에 판매 곡선과 결제 절을 더하거나, 나머지 절은 분석 도우미 템플릿이 맡는다고 정본에 적는다 |
| C-10 | [종료 후] 탭에 봇 회고가 없다: 놓친 봇 비율과 95% 구간, 사후 라벨 누적, 그림자 판정과 어긋난 세션 수. 놓친 봇 비율은 SCR-067에만 있고 이 탭에서 그 화면으로 가는 길도 없다. 명령·경보 시간순 기록(리포트 8절)도 없다 | d5:3256, 04:551 ④, FR-049 | console/pages/dashboard/ui/live/report/(해당 부품 없음), ReportTab.tsx의 FollowUpLinks(조사·연구 둘만) | 덜 만듦 | 중간 | 중간 | 필요 없음 | F-04-25에 붙인다. 표본 검토 결과는 이미 서버에 있어 먼저 잇는다 |
| C-11 | 리포트의 실시간·정산 차이 네 칸(좌석·금액·퍼널·정산)이 계약에는 있으나 서버가 늘 비우고 화면도 그리지 않는다 | analytics.md §8.2 10번 | ops-svc/modules/reports/domain/report.ts:3, console/…/report/ReportQuality.tsx | 덜 만듦 | 중간 | 작음 | 필요 없음 | 마감 실행기의 실시간 대조 결과를 뷰에 싣고 한 줄로 보인다 |
| C-12 | 명령 9(비핵심 기능 끄기)가 끌 수 있는 것이 후기와 전산망 전송 둘뿐이다. 정본은 좌석 추천·찜, 일괄 환불의 새 묶음, 파트너 웹훅 재시도, 광고성 알림 묶음까지 든다 | CT:90, d5:3417 | ops-svc/modules/commands/domain/command-params.ts:103 | 덜 만듦 | 중간(장애 때 짐을 덜 손잡이가 없다) | 중간 | 필요 없음 | 온세일 부하에 닿는 셋(환불 묶음·웹훅 재시도·광고 알림)을 먼저 한다. 찜·추천은 빼는 안도 묻는다 |
| C-13 | 감사 화면에서 좌석·주문의 이력을 찾을 수 없다. 거르기 칸은 불러온 명령 목록 안에서만 글자를 찾는다. 주문 상태 이력(`order_event`)은 purchase DB에 쌓이지만 관제가 읽을 경로가 계약에 없다 | CT:250, d5:3463, FR-031 ③ | console/pages/audit/model/audit.ts:105, `/v1/ops`에 경로 없음 | 덜 만듦 | 중간(분쟁·오버셀 조사) | 중간 | 필요 없음 | 주문번호로 상태 이력을 읽는 경로와 화면을 만든다. 좌석 이력은 그다음 |
| C-14 | 감사 화면의 표는 운영 명령만 보인다. 감사 원장의 다른 기록(판정·승인·열람·보류 등)을 읽는 경로가 없고, 규제 기관 제출용 [원본 로그 내보내기]도 없다. 검증 묶음은 명령 기록 한 줄씩만 낸다. 런북 CLI로 낸 기록도 가려낼 수 없다 | d5:3463·3468, 04:553 ①④⑤ | console/pages/audit/ui/ConnectedPage.tsx:2, model/audit.ts:13, model/audit-filter.ts:13 | 덜 만듦 | 중간 | 중간 | 필요 없음 | 감사 원장 목록 경로(기간·종류·행위자)와 기간 내보내기를 만든다. 사유 필수, 접속기록에 남김 |
| C-15 | 파트너사 화면에 [공연정보 전송] 탭이 없다. 전산망 1일 전송은 core가 돌고 기록도 남기지만 읽을 경로와 화면이 없어, 실패 건은 CS 건으로만 안다. [판매자 정보] 탭의 판매 승인 이력도 없다 | d5:3927·3929, 04:563 ⑤, FR-054 | console/pages/partners/ui/PromoterWorkspace.tsx:15(탭 셋), services/core-svc/src/modules/kopis/(inbound 없음) | 덜 만듦 | 중간(법정 전송) | 중간 | 화면은 필요 없음. 실제 전송은 운영기관 연동 규격 | 전송 기록 읽기 경로와 탭을 만든다 |
| C-16 | 예매 제한 중인 계정의 목록이 없다. CS 책임자가 풀 수 있는 길은 팬이 소명을 냈을 때뿐이고, 계정을 하나씩 찾아야 제한을 안다 | d5:3584, 04:555 ⑦ | console/pages/cs-inbox/ui/ConnectedPage.tsx(탭 없음), cs-approvals/model/booking-restriction.ts:4, `/v1/ops`에 목록 없음 | 덜 만듦 | 중간 | 중간 | 필요 없음 | 제한 목록과 책임자의 직권 해제(사유·재인증)를 만든다 |
| C-17 | 정산 지급 화면에 '정산 건 종류별 건수 요약'이 없다. CS 처리함을 못 여는 열람자에게는 "건수는 정산 지급에서 봅니다"라고 보내므로 막다른 길이다. 서버 경로도 없다 | d5:3811, 04:555 | console/pages/settlements/ui/ConnectedPage.tsx(없음), cs-inbox/ui/ViewerNotice.tsx:19 | 덜 만듦 | 중간 | 작음 | 필요 없음 | 종류별 열린 건 수 경로 하나와 줄 하나를 더한다 |
| C-18 | 수사기관 제공 현황의 반기 통계가 없다. 과기정통부 보고와 중앙행정기관 통보에 쓸 수를 자동으로 만든다고 적었지만 서버·화면·계약 어디에도 없다 | CT:265, 02-requirements.md:86(FR-034 Must), d5:3502 ⑥ | `git grep 반기` 0건(services, apps, openapi) | 덜 만듦 | 중간(법정. 첫 제공이 있는 반기부터) | 작음 | 필요 없음 | 제공 대장에서 반기·종류별 건수를 세어 내려받게 한다. 실제 이용자를 받기 전까지 |
| C-19 | 스캐너 기기의 배정 파트너 변경, 퇴역(RETIRED), 회수 기기 다시 등록, 등록·폐기 이력이 없다. 퇴역 상태를 만드는 코드도 계약도 없는데 화면 거르기에는 '퇴역'이 있다. 파트너가 바뀌면 폐기하고 새로 등록해야 한다 | d5:3855, 04:560 ③⑤⑥ | docs/api/openapi.yaml:8649~8654(등록·코드·폐기만), console/pages/scanner-devices/ui/DeviceDetail.tsx·DeviceFilter.tsx:39 | 덜 만듦 | 중간 | 중간 | 필요 없음 | 배정 변경과 이력을 만든다. 퇴역은 폐기로 충분한지 소유자에게 묻는다 |
| C-20 | 판매 중 탭에 등급별 판매·잔여가 없다. 서버는 등급별로 세지만 위젯 값에 싣지 않고 구역만 보인다 | d5:3237, 04:551 ③ | ops-svc/modules/realtime-table/application/rt-widget-source.ts:39, domain/realtime-table.ts:142 | 덜 만듦 | 중간 | 작음 | 필요 없음 | 위젯 값에 등급 줄을 더하고 표에 [등급·구역] 바꾸기를 둔다 |
| C-21 | 명령 3·11 사후 검토의 '시스템이 채우는' 영향 여덟 칸(막은 홀드·결제, 끝난 결제, 대기 인원, 목표·예산 변화, 차례 전 입장, 대기 오차)이 모두 '세는 곳이 아직 없음'이다. 재인증 시각도 기록하지 않는다 | CT:227(★영향), ADR-0062 | ops-svc/modules/commands/application/post-review.ts:46, console/pages/commands/model/post-review.ts:290 | 덜 만듦 | 중간 | 중간 | 필요 없음 | 이미 있는 지표로 셀 수 있는 다섯을 정지 구간의 값으로 채운다 |
| C-22 | 명령 4의 미리보기(dry-run)가 영향을 하나도 세지 못한다. 최근 5분 요청 수와 진입 시도 수가 늘 '원천 없음'이다. 넓은 대역의 2인 승인자가 근거 없이 승인한다 | d5 §7.3 ③, 04:552 ③ | ops-svc/modules/commands/adapters/control-preview-dry-run-source.ts:57, domain/dry-run.ts:18 | 덜 만듦 | 중간 | 중간 | 로컬은 접근 로그로 가능, 운영은 WAF 로그(AWS) | 게이트웨이 접근 로그(법정 접속기록이 아닌 텔레메트리 갈래)에서 대역별 수를 센다 |
| C-23 | No-Go가 되어도 아무 일도 저절로 일어나지 않는다. 판정은 기록만 되고 입장 일시정지와 공지는 운영자가 따로 보내야 한다. 판정이 없으면 "No-Go로 봅니다"라고 적지만 오픈은 그대로 된다. 정본은 누가 거는지 적지 않았다. 일시정지는 10분이라 사람이 계속 늘려야 한다 | CT:66, d5 §7.2 | ops-svc/modules/readiness/(판정을 읽는 곳 없음), console/pages/dashboard/ui/live/ReadinessChecklist.tsx:236, JudgementDialog.tsx | 기획 빈틈 | 중간 | 작음(글과 예약 단추)~중간(자동) | 필요 없음 | 판정 창에서 '오픈 시각에 입장 일시정지 예약'을 바로 걸게 한다. C-01과 함께 정한다 |
| C-24 | 부정 예매 조치 요청이 취소 마감으로 만료돼도 요청자와 승인자에게 알리지 않는다 | CT:565(C-T68 ③) | ops-svc/modules/investigations/application/fraud-approval-closing.ts(알림 호출 없음), domain/ports.ts:163(보유자 알림만) | 덜 만듦 | 중간 | 작음 | 필요 없음 | 관제 경보나 메일로 알린다 |
| C-25 | 리포트의 명령·CS·비용·SLO 원천 표 넷이 없어 'CS 건수'·'운영 명령'·'여정 SLO'·'1,000장당 비용'이 늘 비고 '값이 없는 지표'로 접힌다(이미 U-12로 알려진 것) | analytics.md §3.2, unbuilt-2026-12-25.md U-12 | data/clickhouse/bronze/(표 없음) | 덜 만듦 | 중간 | 중간 | 명령·CS는 필요 없음. 비용은 AWS | 명령·CS 둘을 먼저 만든다. C-10의 시간순 기록과 같은 원천이다 |
| C-26 | 28일 에러 버짓을 다 쓰면 거는 배포 잠금이 없다. 경보만 있다 | d5 §7.2 '플랫폼' 예, CT:541(C-T44 ④) | deploy/platform/observability/mimir/(규칙만), services/freeze-calendar/src(28일 값 안 봄) | 덜 만듦 | 중간 | 중간 | 실제 동작은 AWS | 배포 단계에서 동결 달력에 붙인다. 지금은 정본에 '아직 없음'을 적는다 |
| C-27 | ops-svc가 차단 목록과 CDN 전환만 바꾸게 하는 AWS 권한 정책이 저장소에 없다 | CT:175, CT:555(C-T58) | infra/modules/(해당 정책 0건) | 덜 만듦 | 중간(보안) | 작음 | 정책 글과 정적 검사는 필요 없음 | C-02와 한 묶음으로 만든다 |

### 낮음

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 고칠 크기 | 외부 계정·AWS·계약 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-28 | 법정 조치 화면에 '같은 내용 차단 지문 목록'이 없다. 지문은 core가 저장하고 새 글을 막는다 | d5:3497, 04:554 ⑨ | console/pages/compliance/ui/connected/NoticePanel.tsx(없음), core-svc …/drizzle-review-store.ts:558 | 덜 만듦 | 낮음 | 작음 | 필요 없음 | 통보 상세에 자동으로 숨긴 글의 수만 보여도 된다 |
| C-29 | 작은 표시 빠짐 묶음: 판매 승인 메뉴의 대기 수 배지, 판매 중지 공연의 '정산 보류 n건', 홈 구성의 변경 이력, CS 필터의 '0건인 종류' 접기, 환불·배상 대기 건의 [입력 요청 다시 보내기](자동 재발송은 있음), 봇 표본 카드의 '허니팟 접촉 없음' | d5:3750·3765·4022·3560·§7.6 표 | console/shared/config/nav.ts, sale-review/ui/SuspensionBanners.tsx:57, notices/ui/connected/, cs-inbox/ui/CaseFilter.tsx, bot-review/ui/SampleCard.tsx | 덜 만듦 | 낮음 | 작음 | 필요 없음 | 배지와 정산 보류 수만 만들고 나머지는 정본에서 빼는 안을 묻는다 |
| C-30 | 관제 콘솔의 데모 막대(데모 승인자로 승인, 요청자 본인으로 승인 시도)가 없다. 서버 시험과 데모 빌드 값은 있다 | CT:166, CT:544(C-T47 ②③⑤) | console/shared/lib/demo-build.ts:4(쓴다고 적었으나 부르는 곳은 법정 조치 하나) | 덜 만듦 | 낮음(면접 데모용) | 중간 | 필요 없음 | 면접 일정이 잡히면 만든다 |
| C-31 | ASN 분류표를 S3에서 1시간마다 읽지 않고 파일로만 받는다. 파일을 새로 내는 곳도 없어, 파일이 없으면 모든 ASN을 '그 밖'으로 본다 | bot-defense.md:517 근처(B-T7 ①) | services/trust-svc/src/main.ts:150, queue-svc/src/start.ts:337 | 덜 만듦 | 낮음 | 중간 | S3 | 배포 단계 |
| C-32 | 동결한 골드를 파일로 보관하는 기능이 없다(권한만 있음) | analytics.md §5.5, A-T19 | data/clickhouse/analytics/0001_users.sql(권한만) | 덜 만듦 | 낮음 | 중간 | 흉내 S3로 가능 | 첫 회차 13개월 전까지 |
| C-33 | 장부와 정리 목록이 코드보다 낡았다. `ledger-notes.md`의 C-T11(자동 감축의 감사 기록), C-T30 ②(새 오류 수), C-T63 ①(지정 없는 조회 시도 기록)은 코드가 있다. `lane6-cleanup.md`의 F-04-12 IR-12·IR-14, F-04-13 IR-21과 `lane5-cleanup.md`의 승인 목록 IR-06도 고쳐져 있는데 열린 채다. 정리 목록 여섯 파일에 '닫힘' 표시가 없는 줄이 1,133개다 | docs/review/ledger-notes.md:564·565·571, docs/lanes/lane*-cleanup.md | services/admission-ctrl/src/modules/leader/application/auto-action-events.ts:78, ops-svc/modules/investigations/adapters/ledger-investigation-access.ts:61, drizzle-investigation-store.ts:204, approvals/application/approval-router.ts:76 | 문서가 낡음 | 낮음 | 중간 | 필요 없음 | 계획서를 확정하기 전에 관제 몫만이라도 다시 대조해 닫는다 |
| C-34 | 없앤 리플레이(ADR-0666)를 아직 있는 것처럼 적은 곳: control-tower §7의 '포렌식 리플레이(SCR-069)' 문단, 용어 사전의 '포렌식 리플레이'. BUILD_ORDER F-04-24의 고칠 문서 목록에 이 둘이 없다 | CT:249, 03-policies-glossary.md:1198, BUILD_ORDER F-04-24 행 | 코드는 아직 있음(§3) | 문서가 낡음 | 낮음 | 작음 | 필요 없음 | F-04-24의 문서 목록에 둘을 더한다 |
| C-35 | 코드 주석이 낡았다: 부정 거래 회차 요약의 '경로가 아직 없어 목업에서 센다'(경로 `fraud-overview`는 있고 화면이 부른다), 미리보기 원천의 'BAT-365가 잇는다' | d5 §1.6 39번(해소 표시 있음) | console/entities/fraud-case/fixtures.ts:159, ops-svc/modules/commands/adapters/unavailable-dry-run-source.ts:2 | 문서가 낡음(주석) | 낮음 | 작음 | 필요 없음 | 그 파일을 고칠 때 함께 |

합계 35건: 높음 5, 중간 22, 낮음 8.

## 2. 같은 원인으로 묶이는 것

- **숫자의 원천**: C-08, C-20, C-21, C-22는 '이미 있는 지표를 명령 화면에 잇는 일'이라 한 묶음이 낫다.
- **온세일 시작**: C-01과 C-23은 함께 해야 뜻이 있다. C-23을 자동으로 만들고 C-01을 두면 모든 오픈이 멈춘 채 시작한다.
- **종료 후**: C-06, C-09, C-10, C-11, C-25는 F-04-25와 같은 화면을 고친다. 순서를 계획서에서 정해야 두 번 고치지 않는다.
- **배포 앞**: C-02, C-03, C-04, C-26, C-27.

## 3. F-04-24~F-04-32가 지금 어디까지 비어 있나

| 묶음 | 지금 상태 |
| --- | --- |
| F-04-24 걷어 내기 | 지울 앱 `apps/forensics`는 116파일, 코드 약 22,400줄이다. 그 밖에 이름이 나오는 파일은 145개다(ADR·리뷰·기록 문서는 뺀 수. ops-svc 32, web-checks 17, console-host 14, api-client 10, tools/ci 9, contracts 8). 서버 모듈 `ops-svc/modules/research-exports` 한 벌, 콘솔 `pages/research-export`, 메뉴 '연구 리플레이', 사건 작업대의 [리플레이 열기], CronJob `research-export-purge`가 살아 있다 |
| F-04-25 단계 표·분 흐름 | 뷰 `mtr_stage_flow`·`mtr_minute_flow`와 응답 칸 `stageFlow`·`minuteFlow` 모두 없음. 쓸 수 있는 부품: 골드 사실 표, `mtr_event_report`, 리포트 탭, `mtr_sales_curve` |
| F-04-26 단계 시각표 | 없음. 쓸 수 있는 부품: 사건 상세, 연결 그래프, 조사 저장소 읽기 |
| F-04-27 규칙 돌려 보기 | 없음. `inv-forensics`의 후보 계산(`cluster.ts`)은 있으나 규칙 판을 입력으로 받지 않는다 |
| F-04-28 조사 기록 1년 | 표 `inv_request_reduced` 없음. 지금은 30일에 모두 지운다 |
| F-04-29·30·31·32 분석 도우미 | 코드 0건(DeepSeek·도우미 이름으로 찾음). 전용 뷰·사용자·계약·화면 모두 없음 |

## 4. 확인하지 못한 것

- 화면을 켜서 눌러 보지 않았다. 모든 판정은 코드와 문서를 읽은 것이다. `docs/review/docker-checklist.md`에 관제 콘솔 확인이 열 줄 넘게 남아 있어, 실제 데이터베이스에서만 드러나는 문제는 이 표에 없다.
- 실제 Prometheus·Sentry·Grafana 주소를 넣었을 때 위젯 식이 값을 내는지.
- C-04의 배포 정의가 다른 가지나 비공개 저장소에 있는지(이 저장소 기준으로는 없다).
- 정리 목록의 열린 줄 1,133개 전부. 관제와 관련돼 보이는 10개만 코드로 견줬고 그 가운데 넷이 이미 고쳐져 있었다.
- 휴대폰·태블릿 배치가 d5 §3.9와 같은지, 문구가 글자까지 같은지.
- 수사기관 반기 보고(C-18)와 신청인 통지(C-05)의 법적 의무 범위. 정본이 든 조문을 옮겼을 뿐 법령 원문은 다시 보지 않았다.

## 5. 확인했고 맞는 것

- **SCR-028 로그인·내 계정**: 로그인, 초대 수락 일곱 단계, 잠금 해제, 비밀번호·인증 앱·패스키·복구 코드, 로그인 기기 끊기가 계약·서버·화면에 모두 있다.
- **SCR-029 대시보드**: T=0·판매 중 위젯 19개와 '판단' 줄, Grafana 링크, 경보 세 묶음과 접힌 줄, 자동 조치, 실시간 표 대체 표시, 입장 탭 지표(첫 키 등록·판정 시간 포함), 결정 기록 작성·목록이 있다(빠진 것은 C-01, C-06~C-11, C-20).
- **SCR-030 운영 명령**: 12종 카탈로그, 안전 한계, 재인증, 2인 승인, 전파·적용 확인, 다시 시도, 런북 한 줄 복사, 입장 일시정지 연장, 회차 고르기 규칙이 있다.
- **SCR-031 감사·리플레이**: 기간·행위자·종류 거르기, 체인·공개 앵커 띠, 시간축 재생, 지난 경보, 명단 다운로드 기록, 검증 묶음 내보내기가 있다.
- **SCR-032 법정 조치**: 통보·자료 요청(추출 승인·제출·폐기 요구)·보안 사고·접속기록 점검·보전 표시와 조치 결과서가 서버까지 이어진다.
- **SCR-045 CS 처리함**: 종류별 전용 패널(이의·남용·취소 뒤 입장·정산 이의·반품·예외 통과·후기 신고·문의 답변·시스템 환불)과 알림 다시 보내기가 있다.
- **SCR-046 승인 업무**: 종류별 카드, 1·2인 기준(30만 원·90일 두 번째 자동 판정), 1영업일 상위 알림, 다시 실행, 부정 예매 조치의 요약·범위 줄이기, 목록 이어 보기가 있다.
- **SCR-047 회차 취소**: 판정, 미리보기, 제2 승인, 결제사 몫별 멈춤·재개 조건, 온세일 미룸, 다시 확정이 있다.
- **SCR-048 판매 승인·공연 그림·검색 이름**: 확인 항목 여섯, 수요 예측과 기본 비율 표시, 규모 올리기, 판매 중지·재개·회차 취소 요청이 있다(셀 수 없는 것은 C-29).
- **SCR-049 정산 지급**: 묶음 요청·승인·반려, 포트원 실행 기록, 잔액, 미수금 네 조치, 정산서 상세가 있다. 지급 승인은 payment가 ops 승인 기록과 다시 대조한다.
- **SCR-053 스캐너 기기**: 등록 코드와 QR, 새 코드, 즉시 폐기, 거르기가 있다(빠진 것은 C-19).
- **SCR-064 계정·세션**: 초대·재초대 세 갈래·역할·삭제·지정·강제 종료·권한 이력이 있다.
- **SCR-065 파트너사**: 등록, 사업자 확인·풀기, 계약 변경 2인, 판매자 정보 검토, 결제사 등록이 있다(빠진 것은 C-15).
- **SCR-066 팬 조회**: 찾기 여섯 가지, 가린 값 열람과 사유, 탭 다섯, 승인 업무 만들기가 있다.
- **SCR-067 봇 표본 검토**: 두 표본 종류, 근거 필수 규칙, 기한, 잠정 추정이 정본과 같다.
- **SCR-068 공지 관리**: 템플릿 승인, 파트너 공지 발송·이력, 홈 구성과 겹친 저장 처리가 있다.
- **SCR-070·071 부정 거래 조사**: 기록 고정, 후보·사건, 외부 게시물 가리기, 소명·조치·이의, 증거 묶음 보존·내보내기 셋이 서버까지 이어진다. 회차 요약 경로도 있다.
- **SCR-073 알림 템플릿**: 등록·검토 C1~C10·제출·활성·폐기·판 비교가 있고 발송기가 활성 판을 읽는다(ADR-0660).
- **계약 전체**: `/v1/ops` 작업 238개 모두 서버가 있다. 로그인·초대 24개는 identity-svc가 맡아 스크립트가 라우트를 못 찾았고, 화면이 부르고 있어 있는 것으로 봤다. 콘솔이 부르지 않는 것은 공개 검증용 둘, 실시간 흐름 둘(직접 연결), 리플레이용 둘(F-04-24가 지움), `pg-circuits` 하나다(회차 취소 화면이 진행률 안의 값을 쓴다).
