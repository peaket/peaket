# 데모 D Terraform 스택(F-09-12, INF-050)

면접·발표 기간에만 켜는 임시 클라우드 데모의 자원을 적는다. 정본은 `docs/planning/05-portfolio-scope.md` §3.1 대조표·`docs/devops.md` §11·ADR-0410·ADR-0325이고, 값의 산술은 `deploy/demo/cloud-plan.yaml`이 정한다. 실행·정리 차례와 기록 양식은 `docs/runbooks/F-09-12-demo-deploy.md`·`docs/review/measurements/F-09-12-demo.template.md`를 본다.

**이 스택은 아직 클라우드에 적용하지 않았다.** 자격 증명·원격 상태·예산 경보 주소·면접 일정이 필요하다. 지금까지 확인한 것은 정적 검사(`node tools/ci/demo-infra.mjs --check`, `terraform fmt`, `terraform validate`)뿐이다.

## 무엇을 만드나

- 단일 노드 k3s용 EC2 `c7g.xlarge` 1대(AL2023 arm64, IMDSv2, gp3 50GB 암호화 루트 볼륨), 공개 서브넷 하나·인터넷 게이트웨이·탄력적 IPv4 하나, SSM 세션용 IAM 역할.
- 컨테이너 데이터 서비스(PostgreSQL·PgBouncer, Valkey, Kafka 호환 단일 노드·Schema Registry, Prometheus·Grafana)는 같은 노드 위에 Helm 차트로 올린다. 관리형 EKS·Aurora·MSK·ElastiCache는 쓰지 않는다(비용, 05-portfolio-scope §3.1).
- 모든 자원에 기본 태그 `Project`·`Environment=demo`·`ManagedBy`·`Owner`·`peaket-portfolio=true`·`ttl`을 붙인다. `ttl`은 적용 시각 + `var.ttl_hours`(기본 6시간)다.
- AWS Budgets `aws_budgets_budget.demo`: 월 COST, 한도 `var.budget_limit_usd`(기본 34달러 [가정], 총 5만 원 ÷ 1,450원), 태그 필터 `user:peaket-portfolio$true`, 실제 지출 50·80·100%와 예측 100%에서 `var.budget_alert_emails`로 이메일 경보. 실제 주소는 저장소의 예시 파일·코드에 적지 않고 커밋하지 않는 `terraform.tfvars`에만 둔다.

## 파일

| 파일 | 담는 것 |
| --- | --- |
| `versions.tf` | Terraform `>= 1.11.0, < 2.0.0`, aws `6.74.0` |
| `backend.tf` | S3 상태(`demo/terraform.tfstate`, `use_lockfile`, `encrypt`) |
| `providers.tf` | 서울 기본 제공자, `default_tags` |
| `variables.tf` | 리전·인스턴스·볼륨·VPC 대역·TTL(기본 6·상한 6)·예산 한도·예산 경보 메일(기본값 없음)·데모 도메인 |
| `locals.tf` | `ttl_expires_at = timeadd(timestamp(), "${var.ttl_hours}h")`와 공통 태그 여섯 |
| `network.tf` | 데모 VPC·공개 서브넷·인터넷 게이트웨이·라우팅 표·80/443만 여는 보안 그룹 |
| `main.tf` | SSM 역할·인스턴스 프로필, k3s 설치 user_data, IMDSv2, 암호화 gp3 루트 볼륨, 탄력적 IPv4 |
| `budgets.tf` | 50·80·100% 실제 지출·100% 예측 이메일 경보 |
| `outputs.tf` | TTL 만료 시각, 공인 IP, 기본 주소, 인스턴스 ID, 예산 이름 |
| `lock-policy.json`·`.terraform.lock.hcl` | 제공자 판·허용 호스트·대상 플랫폼(`linux_amd64`) 고정 |
| `terraform.tfvars.example` | 변수 예시. 실제 계정·도메인·주소는 `terraform.tfvars`에만 적는다 |

## 검사(계정 없이 할 수 있음)

```bash
node tools/ci/demo-infra.mjs --check
node --test tools/ci/demo-infra.test.mjs
terraform fmt -check -recursive infra
terraform -chdir=infra/stacks/demo init -backend=false
terraform -chdir=infra/stacks/demo validate
node tools/local/demo.mjs cloud-plan --check
```

이 PC(Windows)에서는 잠금 파일이 리눅스 플랫폼 해시만 담아 `init`·`validate`가 그대로는 실패할 수 있다. 그때는 `infra/stacks/staging/README.md`의 '잠금 파일'처럼 잠금 파일을 잠시 옮겨 두고 `init -backend=false`·`validate`를 돌린 뒤 그대로 되돌린다.

## 적용과 정리(소유자 승인 뒤에만)

1. 상태 버킷·AWS 계정·예산 경보 주소·면접 일정은 소유자 몫이다. 커밋하지 않는 `terraform.tfvars`에 실제 도메인과 예산 경보 주소를 넣는다.
2. `node tools/local/demo.mjs cloud-plan --check`와 `node tools/ci/demo-infra.mjs --check`가 통과하고, GHCR의 서명된 출시 후보 다이제스트가 `deploy/envs/demo`에 승격돼 있어야 한다(아직 막힘, `docs/review/plans/INF-050-2026-12-16.md`).
3. `terraform -chdir=infra/stacks/demo init -backend-config=...` → `plan`에서 TTL 태그·Budgets 50·80·100%·한도·교체(삭제 뒤 생성)를 확인한 뒤 소유자 승인 창 안에서만 `apply`한다.
4. 정리할 때는 `docs/runbooks/F-09-12-demo-deploy.md`의 cleanup 차례를 따른다. 늘 켜 두지 않는다.

## 경계

- 실제 `terraform plan`·`apply`·`destroy`, DNS 레코드 생성, TLS 인증서 발급, Helm 배포, S1~S9 재생은 소유자 승인 뒤 실행 단계다. 이 파일은 그 절차를 미리 적은 코드·문서다.
- 알림 발송은 기본 꺼짐이고 허용 목록 수신자에게만 켠다. k3s 노드에는 EKS Pod Identity가 없으므로 SES 자격을 어떻게 줄지는 F-09-12 남는 결정이다(`deploy/demo/cloud-plan.yaml`의 `notify.enabled` 기본 꺼짐).
