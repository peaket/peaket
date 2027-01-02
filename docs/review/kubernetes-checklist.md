# 쿠버네티스 단계에서 확인할 것

- **무엇**: 로컬과 Docker 단계에서 '여러 서버를 운영처럼 배치해 봐야 안다'고 적어 둔 목록이다. 쿠버네티스(컨테이너 여러 개를 배치하고 바꿔 주는 도구) 단계에서 차례로 돌려 보며 지운다. 단계의 뜻과 규칙은 [architecture.md](../architecture.md) §8.6 '개발 단계 넷'에 있다(ADR-0614).
- **적는 때**: 앞 단계에서 확인할 수 없는 것을 찾았을 때, CI의 kind 잡(CI 안에 작은 쿠버네티스를 띄우는 검사)이 실패했을 때.
- **적을 것 예**: 서버를 바꾸는 동안의 요청 처리, 리더 교체, 게이트웨이 라우트와 요청 한도, 자동 확장, 네트워크 허용 정책, 배포 값과 비밀 값 연결, 배포 때 도는 DB 준비 작업, 부하와 장애.
- **적지 않을 것**: 업무 로직과 SQL 문제는 [Docker 확인 목록](docker-checklist.md)에 적는다. 실제 클라우드 계정이 있어야만 되는 것은 [BUILD_ORDER.md](../BUILD_ORDER.md)의 '미실행 T4'에 적는다. 비밀 값과 개인정보는 적지 않는다.
- **전부터 남은 것**: 이 목록을 만들기 전의 남은 kind 확인은 BUILD_ORDER의 '목표 안 남은 것'에 있다. 쿠버네티스 단계를 시작할 때 여기로 옮긴다.

## 쓰는 법

- 한 줄에 하나씩 표 맨 아래에 더한다. 상태는 `열림`·`고치는 중`·`닫힘`이다.
- '확인 방법'에는 돌릴 명령이나 시험 파일을 적는다. 명령은 [tools/local/README.md](../../tools/local/README.md)에 있다.
- 닫을 때는 '결과'에 날짜, 돌린 것, 고친 커밋을 적는다. 돌리지 않고 닫지 않는다.

## 목록

| 적은 날 | 기능 | 확인할 것 | 확인 방법 | 상태 | 결과 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-27 | 승인된 좌석맵으로 팔기(LCH-080, ADR-0610) | kind 데모의 구매 서버가 core-svc에서 좌석맵을 읽는지. 지금 데모 값에는 core-svc 주소가 없어 판 파일을 읽는다 | 데모 구매 서버에 core-svc 주소를 넣고, 새로 등록해 승인한 공연의 판매가 열리는지 본다 | 열림 | 2027-01-02 데모 구매 서버에 core-svc 주소를 넣고 렌더 시험으로 확인했다. 남은 것은 kind에서 새 공연을 승인해 판매가 열리는지다 |
| 2026-12-27 | 배포 때 좌석맵 템플릿 넣기(ADR-0611) | 앱보다 먼저 도는 DB 준비 작업이 템플릿 19종을 넣고, 이어서 템플릿으로 그린 좌석맵이 저장되는지. 배포 이미지로 명령만 돌려 봤고 클러스터에서는 돌리지 않았다 | kind에 올린 뒤 DB 준비 작업의 기록과 공연장 표의 TEMPLATE 행 수를 보고, 파트너 화면에서 템플릿 좌석맵을 저장한다 | 열림 | |
| 2026-12-27 | 선예매 명단 다시 넘기기(Q-T36, ADR-0261·0265) | core-svc relay가 `PEAKET_QUEUE_REDIS_URL`을 받아 10분마다 명단 사본을 다시 넣는지. relay는 쿠버네티스 Lease가 있어야 떠서 로컬에서 돌리지 못했다 | 명단이 있는 시험 회차에서 표지 키를 지우고 10분 안에 다시 생기는지 본다 | 열림 | |
| 2026-12-27 | 대기열 Redis 권한(HOT-430) | core-svc는 같은 연결로 회차 설정 `q:{event:E}:cfg`도 쓰는데, 계정 `core-eligibility`는 명단 키만 허용한다. 이 계정으로 붙으면 판매 승인이 회차 설정을 쓰지 못할 수 있다 | `deploy/data/peaket-data.yaml`의 권한으로 Valkey를 띄우고 판매 승인과 명단 올리기를 돌린다 | 열림 | 2027-01-02 계정 `core-eligibility`에 회차 설정 키 셋과 재인증 기록 키를 더했다. 배포 원천의 권한 그대로 만든 실제 Valkey(클러스터 모드)에서 네 가지 쓰기가 되고 다른 키는 막히는 것을 확인했다(`services/core-svc/test-int/queue-redis-account.int.test.ts`, 4개 통과). 남은 것은 ElastiCache에 같은 계정을 만드는 일이다 |
| 2026-12-28 | 결제·좌석 사건을 Avro로(ADR-0645) | payment-svc 서비스·릴레이 파드가 ConfigMap `schema-ids`를 읽고, 등록 Job이 `trade.payments`와 `trade.seats`의 주제 셋을 등록하는지. purchase-svc·queue-svc·payment-svc가 `PEAKET_SCHEMA_REGISTRY_URL`을 받아 등록소에 닿는지(네트워크 정책 포함). 받는 쪽을 먼저, payment-svc를 뒤에 올리는지 | 등록 Job을 돌린 뒤 세 서비스를 차례로 올리고 시작 확인 로그와 `schema_startup_check_unavailable`이 0인지 본다 | 열림 | 2027-01-02 세 서비스의 나가는 허용 목록에 스키마 등록소를 적었다(ADR-0731). 등록소 주소가 아직 없어 포트는 자리 값이다 |
| 2026-12-29 | 매표소 배포 차례(ADR-0648) | identity-svc 마이그레이션(0064·0065)과 새 판이 모두 뜬 뒤에 파트너 웹을 낸다. 앞 판의 identity-svc는 매표 담당 세션의 역할을 비워 답한다. ops-svc 새 판이 먼저 떠야 정산 계좌 변경 감사의 `TOSS_ONSITE` 칸을 받는다 | 배포 차례대로 올리며 매표 담당으로 로그인하고, 계좌 변경 감사가 400으로 거절되지 않는지 본다 | 열림 | |
| 2026-12-29 | 매표소 서비스 사이 길(ADR-0648) | purchase-svc가 payment-svc 단말기 RPC 셋, identity-svc 스캐너 세션 확인, ticket-svc 기기 확인을 부르고, gw-scanner·gw-partner가 매표소 경로를 purchase-svc로 보내는지. `PEAKET_SCANNER_API_ORIGIN`이 ticket-svc의 `PEAKET_PUBLIC_ORIGIN`과 같은 값인지 | 메시 정책을 켠 채 매표소를 열고 한 건을 판다 | 열림 | |
| 2026-12-29 | 매표소 단말기 값(ADR-0648) | payment-svc 서비스 파드와 릴레이 파드가 같은 `PEAKET_PG_ONSITE_*` 값을 받는지. 릴레이에 빠지면 대사가 단말기 거래를 보지 못한다. 흉내 단말기만 내렸을 때 온라인 결제의 서킷이 열리지 않고 새 결제 정지가 서지 않는지 | 데모에서 흉내 서버의 단말기 경로만 멈추고 `payment_pg_circuit_open`을 본다 | 열림 | |
| 2026-12-29 | 스캐너 게이트웨이의 요청 수 제한(ADR-0648, ASVS 2.4.1) | gw-scanner에 기기마다 요청 수 제한이 없다. 매표소를 운영에 올리기 전에 더한다 | 제한을 넘는 요청이 429인지 본다 | 열림 | 2027-01-02 기기마다 분당 600회, 토큰 없는 경로는 출발지마다 초당 100건을 더했다(ADR-0730, 정적 시험 D-T50 ⑧). 남은 것은 실제 게이트웨이에서 429를 보는 일이다 |
| 2026-12-29 | 게이트웨이와 매표소 사이 네트워크 정책(D-T36 ①, ADR-0648) | `MK-01`의 기대 표에 gw-partner·gw-scanner → purchase-svc REST를 더했다. gw-queue·gw-ops는 여전히 거부되는지. 메시 정책은 purchase-svc에 스캐너 세션 확인(`CheckScannerSession`)만 열고 세션 끝내기(`TerminateScannerSessions`)는 막는다 | `tools/local/cluster.mjs mesh-netpol`을 올린 뒤 `node --test tools/local/e2e/mesh-netpol.e2e.mjs`(CI kind 잡) | 열림 | |
| 2026-12-29 | 오류 도구로 나가는 길(ADR-0653) | ops-svc 파드가 `sentry.io` 443으로 나갈 수 있는지(네트워크 정책), 읽기 토큰이 비밀 저장소에서 오는지. 막혀 있으면 '새로 생긴 오류'가 늘 '받지 못함'이다 | 정책을 켠 채 판매 중 탭을 연다 | 열림 | 2027-01-02 ops-svc의 허용 목록에 공인 443을 적었다(ADR-0731). 남은 것은 정책을 켠 채 화면으로 보는 일과 읽기 토큰이다 |
| 2026-12-29 | 관제 입장 현황의 배포 차례(ADR-0653) | ops-svc를 먼저 올려도 옛 ticket-svc·identity-svc의 답을 '세지 못함'·'모름'으로 보이는지. 메시 정책이 ops-svc의 `ListActiveScannerSessions` 호출을 여는지 | 배포 차례대로 올리며 입장 탭을 연다 | 열림 | |
| 2026-12-31 | 판매 30분 전 점검의 운영 원천(C-T25, ADR-0677) | MSK가 내는 지표 이름이 `kafka_server_ReplicaManager_Value{name="UnderMinIsrPartitionCount"}`인지. cert-manager와 Alertmanager를 긁는 설정이 실제 서비스 이름표와 맞는지. Alertmanager의 보내기 지표에 `receiver_name`이 붙는지 | 클러스터의 Prometheus에서 세 지표를 조회하고, 다음 날 09:10에 `peaket:readiness:oncall_test`가 1인지 본다 | 열림 | |
| 2026-12-31 | 변경 동결 지표(D-T3, ADR-0677) | 두 작업이 Pushgateway에 닿는지(네트워크 정책 포함), 동결 창에서 `peaket:readiness:deployments`·`freeze_window`가 값을 내는지 | `suspend`를 푼 뒤 온세일 일정이 있는 날 두 기록 규칙을 조회한다 | 열림 | |
| 2026-12-31 | 점검 대상 주소(C-T25, ADR-0677) | `scrape-exporters.yaml`의 Redis 셋과 화면 셋의 자리 표시자를 실제 값으로 덮고, 점검용 회차를 정한다. 비밀 `peaket-redis-exporter`를 만든다 | `up{job=~".*redis-targets.*"}`와 `probe_success{probe_group="onsale"}`가 셋씩 나오는지 본다 | 열림 | 2027-01-02 코드로 채울 수 없다. Redis 주소는 ElastiCache를, 화면 주소는 도메인을 만든 뒤에야 정해진다 |
| 2026-12-31 | 클라우드 네 항목(C-T25, ADR-0677) | 서버 미리 늘리기·CDN 한도·다른 지역 백업·관리형 유지보수는 AWS 원천이 있어야 한다. 그때까지 운영의 판정은 늘 No-Go다 | AWS 단계에서 `peaket:readiness:prewarm`·`cdn_limits`·`cross_region_backup`·`managed_maintenance` 규칙을 만든다 | 열림 | |
| 2026-12-31 | 판매 핵심 이미지 셋(RX-01) | queue-svc·purchase-svc·payment-svc의 전용 이미지가 두 플랫폼(amd64·arm64)에서 만들어지고 뜨는지. 로컬에서는 바깥 내려받기 없이 이미지를 만들 수 없어 돌리지 못했다 | CI 이미지 잡의 결과를 보고, kind에 합본 대신 셋을 올려 `/ready`가 200인지 본다 | 열림 | |
| 2026-12-31 | 배포 값의 네임스페이스 | ApplicationSet이 모든 앱을 `platform` 네임스페이스로 보낸다. 메시 신원과 내부 주소는 `queue`·`purchase`·`core` 같은 저마다의 네임스페이스를 전제한다 | 환경 값 파일에 네임스페이스 칸을 더한 뒤, 서비스마다 정한 네임스페이스에 뜨는지 본다 | 열림 | 2027-01-02 값 파일의 `namespace` 칸이 네임스페이스와 프로젝트를 정하게 했다. 함께 찾은 결함 둘(모든 앱이 같은 이름, 배포 단위 값이 빠짐)도 고쳤다(ADR-0731). 배포 단위 모두를 승격 값으로 렌더해 확인했다(DP-04·DP-06). 남은 것은 ArgoCD가 실제로 앱을 만드는지다 |
| 2026-12-31 | 정적 작업의 메시 신원 | `platform`은 메시(앰비언트)에 들지 않아 `audit-anchor`·`inv-partition-purge`·`alert-hygiene-report`의 신원이 붙지 않을 수 있다. 그러면 core-svc·ops-svc가 호출을 막는다 | `suspend`를 풀고 한 번씩 띄워 core-svc 호출이 200인지 본다 | 열림 | 2027-01-02 `platform`을 메시에 넣었다(ADR-0731). 남은 것은 작업을 띄워 200을 보는 일이다 |
| 2026-12-31 | 알림 발송 파드(RX-02) | `core-notify-sender`가 purchase-svc의 알림 내용을 읽는지, core-svc는 알림을 보내지 않는지. 지금은 core-svc 전체를 함께 띄워야 해서 `start-env.yaml`의 `sameMain` 값이 모두 있어야 뜬다 | 예매를 확정하고 메일 작업이 `SENT`가 되는지, core-svc 로그에 발송 줄이 없는지 본다 | 열림 | |
| 2026-12-31 | 파트너 웹훅 전용 파드(RX-05, ADR-0717) | `core-webhook-dispatcher`가 `core_notify` 주소 하나로 뜨고, 사설·링크 로컬 대역에는 닿지 못하며, 온세일 윈도우에 재시도를 미루는지. 환경 값이 DB·Kafka·Pod Identity 대역을 열어야 한다 | 받는 주소를 등록해 시험 웹훅을 보내고, 파드 안에서 `169.254.169.254`와 다른 서비스 주소가 막히는지 본다 | 열림 | 2027-01-02 나가는 곳의 허용 목록을 모든 배포 단위로 넓혔다(ADR-0731, `deploy/platform/mesh/egress-networkpolicies.yaml`). 정책 판정기로 원장·Kafka는 닿고 다른 서비스·Redis·메타데이터는 막히는 것을 확인했다. 남은 것은 실제 CNI에서 보는 일이다 |
| 2026-12-31 | 스트림 작업자 넷과 심장 박동(RC-02) | `ops-rt`·`analytics-ingest`·`inv-ingest`·`trust-reassess`가 표 이전 뒤 뜨고 Kafka와 ClickHouse에 닿는지. `inv-ingest`는 공연일 ConfigMap `inv-event-dates`를 만드는 일이 아직 없다 | 네 파드의 `/ready`와 `stream_consumer_lag_records`를 보고, 판매 중 탭의 잔여석이 503이 아닌지 본다 | 열림 | 2027-01-02 공연일 목록을 만드는 작업을 더했다(아래 '조사 적재의 공연일 목록' 줄) |
| 2027-01-01 | 조사 적재의 공연일 목록(RC-02) | `inv-ingest`가 읽는 ConfigMap `inv-event-dates`(회차마다의 공연일)를 만드는 일이 없다. 손으로 만들지 않으면 파드가 뜨지 않고, 새 회차를 더할 때마다 다시 적어야 한다 | core-svc의 회차 일정에서 이 목록을 만드는 정기 작업을 둔 뒤, 회차를 하나 더하고 그 회차의 조사 기록이 맞는 보존 기한으로 쌓이는지 본다 | 열림 | 2027-01-02 10분마다 회차 일정으로 목록을 다시 쓰는 작업과 경보를 만들고, 적재기가 켜 둔 채로 다시 읽게 했다(ADR-0729). core-svc와 쿠버네티스 API를 흉내 낸 서버로 확인했다. 남은 것은 클러스터에서 권한과 ArgoCD가 목록을 되돌리지 않는지를 보는 일이다 |
| 2026-12-31 | 경보 티켓 중계(RC-02) | Alertmanager가 `alert-issue-relay`에 닿고 티켓이 열리는지. GitHub 앱은 소유자가 만든다 | SEV3 시험 경보 하나를 넣어 이슈가 하나 생기고 해제 때 닫히는지 본다 | 열림 | |
| 2026-12-31 | 감사·차단 정리 작업 셋(RC-03) | 읽기 전용 루트에서 도는지, KMS 확인 권한만으로 감사 확인이 되는지, 공개 버킷 둘에 올라가는지, 기한이 지난 차단이 빠지는지 | `suspend`를 푼 뒤 끝 코드와 `control-jobs` 경보 셋이 조용한지 본다 | 열림 | |
| 2026-12-31 | 28일 예산 잠금(C-T44, ADR-0717) | `freeze-calendar`가 Mimir raw 테넌트를 읽는지, 앞 실행의 `freeze.json`을 이어 받는지 | 시험 값을 0 아래로 넣었다가 올리며 `deploy_budget_lock_active`가 1에서 0으로 바뀌는지 본다 | 열림 | |
| 2027-01-02 | 나가는 통신의 허용 목록(ADR-0731, RX-05) | 허용 목록을 켠 채 모든 배포 단위가 뜨고 저장소와 바깥 제공자에 닿는지. 사설망 대역 `10.20.0.0/16`과 스키마 등록소 포트는 자리 값이다. 게이트웨이 프록시, 웨이포인트, 정적 작업의 나가는 통신은 아직 막지 않는다 | `deploy/platform/mesh/egress-allow.yaml`의 대역을 실제 값으로 맞추고 정책을 적용한 뒤 모든 `/ready`가 200인지, 파드 안에서 허용하지 않은 주소가 막히는지 본다 | 열림 | |
