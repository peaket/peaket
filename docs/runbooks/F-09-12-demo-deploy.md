# F-09-12 면접 기간 임시 클라우드 데모 켜기·재생·정리

- **독자와 용도**: 소유자·플랫폼 담당이 면접·발표 기간에만 임시 클라우드 데모(D)를 켜고, S1~S9를 재생하고, TTL·정리 차례로 지운 뒤 구성·비용·주소를 기록할 때 따라 하는 절차다.
- **정본**: [docs/planning/05-portfolio-scope.md](../planning/05-portfolio-scope.md) §3.1 대조표·§5, [docs/devops.md](../devops.md) §5.1·§11, [docs/infra.md](../infra.md) §3, [ADR-0325](../adr/0325-two-demo-paths-local-and-cloud.md)·[ADR-0410](../adr/0410-production-design-and-low-cost-demo-deployment.md)·[ADR-0420](../adr/0420-notify-demo-allowlist-and-ses-terraform-design.md), `deploy/demo/cloud-plan.yaml`, `infra/stacks/demo/README.md`, 최종 기록 [INF-050-2026-12-16](../review/plans/INF-050-2026-12-16.md). 정본과 다르면 정본이 이긴다.
- **경계**: 이 문서의 실제 실행(AWS `terraform apply`·비용 지출·DNS·TLS·Helm 배포·S1~S9 재생·정리)은 **아직 미실행**이다. 소유자 몫인 AWS 계정·자격 증명, 실제 예산 경보 주소(저장소에 적지 않고 AWS Budgets에 직접 넣는다), 면접 일정이 없다. 예시의 도메인·주소는 예약 도메인(`*.example`)과 자리표시만 쓴다.
- **켜기 전 막힘(2026-12-16)**: ① `deploy/envs/demo` 승격 값과 GHCR 서명 출시 후보 다이제스트가 없다. `v1.0.0` main push CI의 이미지 게시 여섯이 GHCR 403으로 실패했고, `release/1.0.0`은 게시하지 않으며, `promote`가 만든 값 파일이 없다. 확인한 GHCR 패키지는 익명 토큰이 403이고 공개 패키지 페이지가 404라 `image.pullSecrets: false`(공개 패키지) 전제와 어긋난다. 최신 `develop`이 게시한 여섯 이미지는 출시 후보가 아니고 데모가 쓰는 열세 이미지 가운데 열은 CI가 만들지 않는다. 소유자가 패키지를 공개로 바꾸고 출시 후보를 서명 게시·승격하기 전에는 시작하지 않는다.

## 1. 시작 전 점검(계정 없이도 대부분 가능)

저장소 뿌리에서:

```bash
node tools/local/demo.mjs cloud-plan --check
node tools/local/demo.mjs cloud-plan --check --json
node tools/ci/demo-infra.mjs --check
terraform fmt -check -recursive infra
node --test tools/local/demo-cloud-plan.test.mjs tools/ci/demo-infra.test.mjs tools/local/demo.test.mjs tools/local/demo-notify.test.mjs
```

- `cloud-plan --check`가 `ok: true`이고 `estimatedKrw`(시간당 추정 × TTL × 환율 + 알림 상한 비용)가 `remainingKrw`(총 예산 50,000원 - `spentKrw`) 이하여야 한다. 2026-12-16 기준 2,995원(2,971원 + 24원)이다. 예산 경보는 남은 예산의 50·80·100%에 이메일로 건다.
- `deploy/envs/demo/*.yaml`의 승격 값과 GHCR 서명 다이제스트가 있는지 본다. 없거나 공개 패키지가 아니면 **여기서 멈춘다**(① 막힘).
- 소유자 확인: AWS 계정·자격 증명, 실제 예산 경보 이메일 주소(저장소 밖 `terraform.tfvars`에만), 면접 일정과 승인 기간.
- Terraform 검사는 `infra/stacks/demo/README.md`의 '검사(계정 없이 할 수 있음)'를 따른다. 이 PC(Windows)에서 잠금 파일의 리눅스 플랫폼 해시 때문에 `init`·`validate`가 실패하면 잠금 파일을 잠시 옮겼다가 되돌리는 절차를 쓴다.

## 2. 켜기(소유자 승인 기간에만)

1. 상태 버킷을 준비하고 `infra/stacks/demo`에서 원격 상태를 잇는다(버킷·계정 이름은 저장소에 적지 않는다, docs/devops.md §9.1).
2. 커밋하지 않는 `infra/stacks/demo/terraform.tfvars`에 실제 `budget_alert_emails`·`demo_domain`을 넣는다. `terraform.tfvars.example`의 예시 주소·도메인은 실제 값이 아니다.
3. `terraform -chdir=infra/stacks/demo plan`으로 확인한다: 단일 EC2 `c7g.xlarge`·gp3 50GB 암호화 루트 볼륨·IMDSv2·SSM 역할·탄력적 IPv4·VPC 하나, 모든 자원의 `ttl` 태그와 `peaket-portfolio=true`, `aws_budgets_budget.demo`의 50·80·100% 실제 지출·100% 예측 이메일 경보, 관리형 EKS·Aurora·MSK·ElastiCache 없음, 교체(삭제 뒤 생성) 없음. 다르면 멈추고 소유자에게 다시 묻는다.
4. 소유자 승인 창 안에서 `terraform -chdir=infra/stacks/demo apply`를 실행한다. 출력 `ttl_expires_at`·`public_ip`·`demo_url`·`instance_id`·`budget_name`을 기록 양식에 옮긴다.
5. `public_ip`를 데모 호스트 이름의 DNS 레코드로 잇는다(직결·TLS, 인증서는 Let's Encrypt HTTP-01을 쓴다). 이름은 저장소에 실제 도메인으로 적지 않는다.
6. 단일 노드 k3s에 같은 Helm 차트를 `deploy/envs/demo` 값(서명된 GHCR 다이제스트, `PEAKET_ENV=demo`, 끌어오기 비밀 없음)으로 올린다. 컨테이너 데이터 서비스(PostgreSQL·PgBouncer, Valkey, Kafka 호환 단일 노드·Schema Registry, Prometheus·Grafana)는 같은 노드에 둔다. ClickHouse는 끈다. 결제는 `pg-simulator` 시험 키만 쓴다.
7. DB 마이그레이션 뒤 `node tools/local/demo-seed.mjs --apply`로 기본 합성 시드를 넣는다. 클라우드 경로는 공개·관리 API만 쓴다. 로컬 데모의 직접 SQL 예외(`deploy/envs/demo/README.md`)는 쓰지 않는다; 필요한 API가 없으면 멈추고 기록한다.
8. 알림을 켤 때만 `deploy/demo/cloud-plan.yaml`의 `notify.enabled`를 켜고 `cloud-plan --check`를 다시 돌린다. 허용 목록은 Secrets Manager `peaket/demo/notify/test-allowlist`에만 넣는다. k3s에는 EKS Pod Identity가 없어 SES 자격 방식과 D 이미지의 `NODE_ENV=production`이 메일을 `ses`로 강제하는 문제는 F-09-12 남은 결정이다([F-06-6-notify-providers.md](F-06-6-notify-providers.md) §6).

## 3. S1~S9 재생

1. `node tools/local/demo.mjs play`로 로컬과 같은 S1~S9를 재생한다. 접속 정보(`.cache/peaket-tools/demo-contract.json`)가 켠 데모의 호스트·인증서를 가리키게 하고, 결과와 걸린 시간은 측정 기록에 남긴다.
2. 실패한 시나리오가 있으면 지우기 전에 실패 단계·마지막 출력을 기록 양식에 남긴다. 통과로 세지 않는다.

## 4. TTL·정리

1. TTL(`ttl_expires_at`)이 지나면 정리 작업이 `peaket-portfolio=true` 태그 자원을 지운다. 정리 작업이 없거나 실패하면 소유자가 `terraform -chdir=infra/stacks/demo destroy`로 지운다. 늘 켜 두지 않는다.
2. 정리 차례는 `deploy/demo/cloud-plan.yaml`의 `cleanup` 일곱 항목과 같다.
   1. **cluster**: k3s 워크로드·서비스를 먼저 지우고 노드를 정리한다.
   2. **load-balancer**: 탄력적 IPv4 연결을 풀고 부하 분산 자원이 남지 않았는지 확인한다.
   3. **dns**: Route 53 데모 레코드를 지운다.
   4. **secrets**: Secrets Manager의 데모 네임스페이스 비밀(`peaket/demo/…`)을 지운다.
   5. **volumes**: EBS 볼륨·스냅숏을 지우고 삭제 보호가 없음을 확인한다.
   6. **logs**: CloudWatch 로그 그룹을 지운다.
   7. **notify**: 데모 발송 키를 폐기하고 허용 목록을 비운다.
3. `aws resourcegroupstaggingapi get-resources --tag-filters Key=peaket-portfolio,Values=true`로 남은 자원이 0인지 확인한다. 예산·청구에서 실제 비용을 확인해 기록한다.
4. 다음에 다시 켤 때는 실제 쓴 돈을 `deploy/demo/cloud-plan.yaml`의 `spentKrw`에 적고 `cloud-plan --check`로 남은 예산을 다시 본다.

## 5. 구성·비용·주소 기록

- 실제 기록은 `docs/review/measurements/F-09-12-demo.template.md` 양식을 채워 같은 폴더에 남긴다. 실제 계정 번호·예산 경보 주소·비밀 값은 기록에 적지 않고 어디에 넣었는지만 적는다.
- 기록에는 어느 구성(D)에서 잰 것인지, 추정 비용과 실제 비용, 남은 예산, 공개 주소, 면접 기간, 정리 시각과 잔여 자원 0 확인을 남긴다.
