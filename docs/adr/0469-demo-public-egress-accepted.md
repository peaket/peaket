# ADR-0469: 임시 데모 D 단일 노드의 공개 인터넷 송신을 받아들인다

- **상태**: 채택(2026-12-16, 추천 적용). 구현은 INF-050-demo-2026-12-16이 만든 `infra/stacks/demo`이다.
- **관련**: [docs/planning/05-portfolio-scope.md](../planning/05-portfolio-scope.md) §3.1 데모 D, [docs/devops.md](../devops.md) §4.4 외부 보안 검사 게이트, [docs/runbooks/F-09-12-demo-deploy.md](../runbooks/F-09-12-demo-deploy.md), [ADR-0263](0263-external-security-scan-tools-pinned-semgrep-replaced.md), [ADR-0417](0417-trivy-accepted-results-queue-files-developers-waf-scanner-nlb.md), [ADR-0410](0410-production-design-and-low-cost-demo-deployment.md).
- **관련 ID**: INF-050, F-09-12.

## 맥락

- 면접 기간에만 켜는 임시 클라우드 데모는 고정 예산(남은 50,000원) 안에서 단일 노드 k3s EC2 한 대(`c7g.xlarge`, 6시간)로 올린다. NAT 게이트웨이·VPC 끝점·관리형 데이터 서비스를 두지 않는다(`deploy/demo/cloud-plan.yaml`).
- 이 EC2는 시작할 때 `get.k3s.io`에서 k3s를 받고, GHCR에서 데모 이미지를 받고, SSM 에이전트로 AWS API에 닿아야 한다. 대상 주소가 GitHub·AWS·이미지 레지스트리의 공개 주소로 계속 바뀌므로 좁은 고정 CIDR 허용 목록은 곧 낡아 데모가 뜨지 않는다.
- 보안 그룹은 인바운드 80·443만 공개하고 SSH를 열지 않으며(SSM 세션만), IMDSv2를 강제하고 루트 볼륨을 암호화하며 TTL로 지운다. 그래도 공개 egress 규칙(`protocol = "-1"`, `cidr_blocks = ["0.0.0.0/0"]`)은 Trivy `AWS-0104`(치명 9.5, `aws-ec2-no-public-egress-sgr`)에 걸린다.
- 저장소는 Trivy 인라인 무시 주석을 금지하고(`tools/ci/scan-gate.test.mjs`·`platform-security`), 고칠 것이 아니라 설계로 받아들인 IaC 결과는 근거 ADR과 다시 볼 날을 적은 `scan-exceptions.json`의 받아들인 결과 줄로 남기게 한다(ADR-0263 결정 12).

## 결정

1. `infra/stacks/demo/network.tf`의 데모 보안 그룹 공개 egress(`AWS-0104`)를 설계로 받아들인다.
2. 완화는 다음을 함께 둔다: 인바운드 80·443만(SSH 없음, SSM만), IMDSv2·암호화 gp3 루트 볼륨, 단일 임시 노드·6시간 TTL 파괴, 예산 경보 50·80·100%, 비밀은 저장소 밖 tfvars·SSM에만, 운영 환경에 배포하지 않음.
3. 받아들인 결과는 `tools/ci/scan-exceptions.json`에 `trivy-config` `AWS-0104` `infra/stacks/demo/network.tf`, `ADR-0469`, `count: 1`, `reviewOn: 2027-12-16`으로 적는다.

## 결과

- 좋은 점: 데모를 고정 예산 안에서 실제로 띄울 수 있고, IaC 게이트가 이 위험을 보이지 않게 숨기지 않고 ADR과 다시 볼 날로 드러낸다.
- 나쁜 점: 데모 노드가 탈취되면 공개 인터넷으로 나갈 수 있다. 그래서 데모에는 운영 비밀을 두지 않고, 면접 기간에만 켜고 TTL 뒤 반드시 지운다.
- 남는 한계: 실제 AWS 계정·배포는 소유자 몫이며, 이 ADR은 로컬 구성과 검사기만 다룬다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| NAT 게이트웨이를 두고 egress를 VPC CIDR로 좁힌다 | NAT 게이트웨이 시간·데이터 요금과 관리 부품이 늘어 고정 예산·단일 노드 데모에 맞지 않는다. 보안 그룹은 목적지 공개 주소를 보므로 NAT만으로 CIDR 제한이 풀리지도 않는다 |
| VPC 끝점으로 SSM·S3만 연다 | GHCR·k3s 설치 주소는 VPC 끝점 밖이라 데모 이미지와 k3s를 받을 수 없다 |
| 공개 CIDR 목록을 고정한다 | GitHub·AWS 공개 주소가 바뀌면 데모가 시작에 실패하고, 면접 전에 목록을 계속 맞춰야 한다 |
| Trivy 인라인 무시 주석을 단다 | 저장소 정책이 인라인 무시를 금지하고, 근거·다시 볼 날이 기록에 남지 않는다 |
| egress 규칙을 지운다 | Terraform/AWS 기본값이 모든 송신을 허용해 위험은 그대로이면서 검사에서만 숨겨진다 |

## 되돌릴 조건

- 데모를 운영에 가까운 다중 노드·관리형 구성으로 바꾸거나 NAT·VPC 끝점을 두게 되면 이 받아들인 결과를 지우고 egress를 `0.0.0.0/0` 밖으로 좁힌다.
- Trivy `AWS-0104`와 같은 규칙이 포트별 허용을 구분하게 바뀌면 80·443만 남기는 규칙으로 다시 검토한다.
- 다시 볼 날(2027-12-16)이나 데모 배포 전에 소유자가 더 좁힌 허용 목록을 주면 그때 바꾼다.
