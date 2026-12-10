# ADR-0441: WAF 로그·CloudTrail 탐지는 스캔 작업이 Pushgateway 지표를 내고 Alertmanager가 경보한다

- **상태**: 채택(2026-12-05, 추천 적용). F-09-6의 남은 T1(BOT-140 꼬리)의 저장소 몫을 정한다. 실제 AWS 자원·첫 실제 스캔은 T4다.
- **관련**: [docs/BUILD_ORDER.md](../BUILD_ORDER.md) F-09-6·BOT-140, [docs/observability.md](../observability.md) §5·§9, [docs/infra.md](../infra.md) §9, [docs/security/asvs/auth.md](../security/asvs/auth.md) 고시 제6조 제1항, [ADR-0139](0139-personal-data-cross-border-transfer-register.md), [ADR-0144](0144-edge-load-balancer-shared-fate-separation-and-failure-response.md), [ADR-0321](0321-admin-auth-gateway-cookies-origin-ops-allowed-ips.md), [ADR-0373](0373-seven-day-completion-scope-and-light-process.md), [ADR-0403](0403-inv-forensics-image-mimir-alertmanager-t3-gateway-502-504.md)
- **관련 ID**: F-09-6, BOT-140, F-09-6-t1

## 맥락

- F-09-6의 T1은 "WAF 로그 탐지·CloudTrail 경보 규칙"이고, 저장소에 없어 이 행이 맡는다. WAF 규칙·웹 ACL·관제 허용 IP·WAF 로그 필터는 `infra/modules/cloudfront-waf`에 이미 있지만, 로그를 읽어 탐지하는 규칙과 CloudTrail 경보 규칙은 없다.
- WAF 로그는 정본이 서울 S3에만 두고 CloudWatch Logs·Firehose로 보내지 않는다(ADR-0139 결정 8). CloudFront 범위 웹 ACL 로그를 서울 S3로 받을 수 있는지는 아직 확인되지 않았다(open-items 50).
- 기존 경보는 PrometheusRule → Alertmanager → IRM·Slack·GitHub Issues이고, `severity`·`kind`·`runbook_url`을 규칙 주석으로 검사한다(`alert-check`). AWS CloudWatch 알람·SNS를 새로 붙이면 이 경로와 런북·억제를 우회한다.
- 일회 작업이 Pushgateway로 지표를 미는 꼴은 `access-log` 차트와 `freeze` 작업에 이미 있다. ops-svc는 일회 진입점과 S3·WAF SDK를 이미 쓴다.

## 결정

1. **WAF 로그는 S3에서 읽는다.** 스캔 작업은 설정으로 받은 WAF 로그 버킷·접두사에서 최근 창의 오브젝트만 읽는다. 새 로그 목적지·CloudWatch Logs·Firehose·Athena 카탈로그를 만들지 않는다. 로그 필터가 이미 버린 허용 판정은 다시 세지 않는다.
2. **CloudTrail은 `LookupEvents`로 읽는다.** 조직 추적 S3 버킷을 새로 만들거나 읽지 않고, 계정의 기본 이벤트 기록(90일)에서 설정한 지역(`ap-northeast-2`·`us-east-1` 기본)의 최근 창만 읽는다. 조직 추적·Object Lock은 감사 보존 T4/소유자 몫으로 남긴다.
3. **탐지 결과는 Pushgateway 지표다.** 스캔 작업은 `security_audit_window_events{source,rule,webacl}`·`security_audit_scan_result`·`security_audit_scan_records`·`security_audit_scan_last_success_timestamp_seconds`를 `job=security-audit`, `source=<source>` 그룹으로 민다. 누적 카운터가 아니라 창 안 건수 게이지라 겹치는 창을 다시 읽어도 같은 값을 낸다.
4. **경보는 기존 PrometheusRule·Alertmanager가 낸다.** 경보 이름·`severity`·`kind`·`runbook_url`·`dashboard_url`을 규칙 파일에 두고 `alert-check`·`promtool`로 시험한다. SNS·CloudWatch 알람을 새 경보 경로로 만들지 않는다.
5. **규칙은 데이터, 판정은 순수 평가기다.** `deploy/security/audit-rules.json`이 이벤트 조건·임계값·`metric`·`groupBy`를 갖고, 평가기는 입력 레코드만 받아 지표를 계산한다. AWS 어댑터는 얇게 두어 가짜 클라이언트로 시험한다.
6. **식별자는 가린다.** WAF `clientIp`·CloudTrail `sourceIPAddress`는 IPv4 `/24`·IPv6 `/48`로 가려 로그에만 쓰고 지표 라벨에 넣지 않는다. `webaclId`는 이름만 쓰고 계정 ID가 든 ARN은 버린다. `userIdentity.arn`은 비교에만 쓴다. 계정 ID·ARN·버킷 이름은 저장소에 두지 않고 Terraform 변수·작업 환경 값으로만 받는다.
7. **T4 경계**: WAF 로그 버킷·웹 ACL 로그 설정·CloudTrail 조직 추적·IAM/Pod Identity 실제 생성·CronJob 활성화·Pushgateway 배포·첫 실제 스캔·임계값 보정은 T4다. 이 ADR은 저장소 쪽 결정만 닫는다.

## 대안과 기각 이유

| 대안 | 기각 이유 |
| --- | --- |
| CloudWatch Logs 지표 필터 + CloudWatch 알람 | WAF 로그가 CloudWatch Logs에 없다(ADR-0139). CloudTrail만 하면 WAF 요구를 못 채운다 |
| SNS·EventBridge로 즉시 경보 | Alertmanager의 `severity`·`kind`·런북·억제·IRM 경로를 우회한다. 클러스터 안 Alertmanager로 닿는 공개 HTTPS 구독도 없다 |
| Athena 예약 쿼리 + 결과 알람 | 쿼리 결과 건수를 CloudWatch 알람으로 바꾸는 중간 장치가 또 필요하고, Pushgateway 경로보다 부품이 많다 |
| WAF 로그를 Loki로 보내 Grafana 경보 | 원문 IP·헤더가 미국 리전 CloudFront 로그에서 서울 Loki로 옮겨져 국외 이전·보존 범위가 커진다(ADR-0139) |
| CloudTrail 조직 추적 S3를 스캔 | 관리 계정·교차 계정 버킷 정책이 필요해 T1이 소유자 결정에 묶인다. `LookupEvents`는 같은 계정에서 바로 읽는다 |

## 결과

- 좋은 점: AWS 계정 없이 규칙·평가기·경보를 시험할 수 있고, 경보 경로가 하나로 유지된다. WAF 로그의 원문 IP가 새 저장소로 복사되지 않는다.
- 나쁜 점: WAF는 S3 전달 지연과 5분 창[가정], CloudTrail은 1분 주기[가정]만큼 탐지가 늦다. Pushgateway가 없으면 지표가 없고, 스캔 작업이 처음 한 번도 성공하지 못한 환경은 `stale` 경보가 울리지 않는다(T4 첫 성공 확인으로 메운다). `LookupEvents`는 자원 단위 권한이 없어 `Resource: "*"`에 `aws:RequestedRegion` 조건을 걸어야 한다.
- 되돌릴 조건: WAF 로그를 서울 S3로 받을 수 없어 소유자가 로그를 끄면 WAF 탐지는 멈추고 CloudTrail 규칙만 남긴다. CloudWatch 알람·SNS 경로를 소유자가 고르면 결정 3·4를 다시 쓴다. Pushgateway 대신 스캔 결과를 DB에 남기는 꼴로 바꾸면 `access-review-sweep`처럼 상시 파드가 지표를 읽는 길로 옮긴다.
