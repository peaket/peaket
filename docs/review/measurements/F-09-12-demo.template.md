# F-09-12 임시 클라우드 데모 기록(양식)

- **상태**: 아직 실행하지 않았다(2026-12-16 기준 미실행 — 소유자 AWS 계정·예산 경보 주소·면접 일정과 GHCR 서명 출시 후보 다이제스트 대기). 이 파일은 기록 양식이고, 실제 실행 뒤 같은 폴더에 실행 날짜·이름을 붙인 기록 파일로 채운다.
- **정본**: [docs/planning/05-portfolio-scope.md](../../planning/05-portfolio-scope.md) §3.1·§5, [docs/devops.md](../../devops.md) §11, `deploy/demo/cloud-plan.yaml`, [F-09-12-demo-deploy.md](../../runbooks/F-09-12-demo-deploy.md), [INF-050-2026-12-16](../plans/INF-050-2026-12-16.md).
- **비밀·개인정보 경계**: AWS 계정 번호·예산 경보 이메일 주소·비밀 값·토큰은 이 양식에 적지 않는다. 값이 어디에 들어갔는지만 적는다.

## 1. 실행 정보

| 항목 | 값 |
| --- | --- |
| 실행 날짜·면접 기간(시작~끝) | `<YYYY-MM-DD HH:mm KST ~ YYYY-MM-DD HH:mm KST>` |
| 소유자 승인 | `<승인 시각·방법>` |
| 실행 커밋 | `<git rev-parse HEAD>` |
| AWS 계정·상태 버킷 | 저장소에 적지 않음. `<어디에 설정했는지>` |
| 예산 경보 주소 | 저장소에 적지 않음. AWS Budgets `aws_budgets_budget.demo`의 `var.budget_alert_emails`(커밋하지 않는 `terraform.tfvars`) |
| 데모 Terraform | `infra/stacks/demo`, `execution`/`spentKrw`는 `deploy/demo/cloud-plan.yaml` |

## 2. 구성(2026-12-16 확정, `deploy/demo/cloud-plan.yaml`의 `selection`)

| 영역 | D 선택 | 실제 확인 |
| --- | --- | --- |
| 실행 무대 | 단일 노드 Kubernetes k3s(EC2 `c7g.xlarge` 1대) | `<terraform output instance_id·인스턴스 종류>` |
| 주 DB | 컨테이너 PostgreSQL 1개·PgBouncer | `<배포 이름·복제 수>` |
| 캐시·대기열 상태 | 컨테이너 Valkey 1개 | `<배포 이름·복제 수>` |
| 메시징 | Kafka 호환 단일 노드(Strimzi KRaft 1대)·Schema Registry | `<브로커·토픽 확인>` |
| 분석 | ClickHouse 끔 | `<켜지 않았는지 확인>` |
| 입구 | 직결·TLS(탄력적 IPv4 1개, Let's Encrypt) | `<호스트·인증서 만료일>` |
| 관측 | 클러스터 안 단일 Prometheus·Grafana(추가 비용 0) | `<접속 경로>` |
| 결제·알림 | 결제사 시험 키(`pg-simulator`)·알림 허용 목록 수신자(기본 꺼짐) | `<notify.enabled·허용 목록 위치>` |

## 3. 비용

| 항목 | 값 |
| --- | --- |
| 계획 시간당 추정·TTL·환율 | `<cloud-plan --check 출력>` |
| 켜기 전 남은 예산 | `budgetKrw - spentKrw = <원>` |
| 추정 비용 | `<infraKrw + notifyKrw = 원>` |
| 실제 비용(AWS 청구·Cost Explorer) | `<원 또는 달러·환산 기준일>` |
| 켠 뒤 남은 예산(`spentKrw` 반영) | `<원>` |
| 예산 경보 50·80·100% 설정 확인 | `<AWS Budgets·알림 대상>` |
| TTL 태그 확인 | `<ttl_expires_at·peaket-portfolio=true>` |

## 4. 주소

| 항목 | 값 |
| --- | --- |
| 기본 주소 | `<https://...>` |
| 게이트웨이 주소(www·api·queue·partner·ops-api·console·scanner) | `<실제 호스트, 도메인만>` |
| TLS 인증서 만료 | `<날짜·발급자>` |
| DNS 레코드 위치 | `<호스팅 영역·레코드 이름>` |

## 5. 재생 결과(S1~S9)

| # | 시나리오 | 결과 | 걸린 시간 | 실패 단계·까닭 |
| --- | --- | --- | --- | --- |
| S1 | 하이브리드 공연 예매 | `<통과·실패>` | `<초>` | — |
| S2 | 매진과 취소표 알림 | `<통과·실패>` | `<초>` | — |
| S3 | 결제 실패와 결과 불명 | `<통과·실패>` | `<초>` | — |
| S4 | 선착순·자동 배정 | `<통과·실패>` | `<초>` | — |
| S5 | 양도와 취소 | `<통과·실패>` | `<초>` | — |
| S6 | 공연 등록과 판매 승인 | `<통과·실패>` | `<초>` | — |
| S7 | T=0 관제 | `<통과·실패>` | `<초>` | — |
| S8 | 공연 당일 입장 | `<통과·실패>` | `<초>` | — |
| S9 | 회차 취소와 배상 | `<통과·실패>` | `<초>` | — |

- 측정 파일·실행별 기록 위치: `<경로>`
- 이 기록은 D 구성에서 잰 것이고 로컬 kind·실서비스 구성의 수치와 섞지 않는다.

## 6. 정리

| 항목 | 값 |
| --- | --- |
| 정리 시작·끝 | `<시각>` |
| cleanup 일곱 차례(cluster·load-balancer·dns·secrets·volumes·logs·notify) | `<각 결과>` |
| 잔여 `peaket-portfolio=true` 자원 | `<0건 확인 명령·출력>` |
| 실제 비용 마감·남은 예산 | `<원>` |
| 다음에 켤 때 바꿀 `cloud-plan.yaml` 값 | `<spentKrw·ttlHours·환율 등>` |
