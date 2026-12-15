# 작업 계획: INTEGRATE-2026-12-16-wave2-ci — wave2 통합 뒤 CI의 게이트웨이 생성물·IaC 검사 실패를 고친다

- **묶음**: `INTEGRATE-2026-12-16-wave2-ci`(CI·시험, INF-010·F-09-12·INF-050). 정본: `docs/devops.md` §4.4 외부 보안 검사 게이트(ADR-0263), `docs/infra.md` §4.1 경로·메서드 생성물, `docs/planning/05-portfolio-scope.md` §3.1 데모 D.
- **바탕**: `origin/develop` `461282c03`, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane30-wave2-ci-fix-2026-12-16`.

## 실패 확인

CI 실행 `49662105335`(461282c03)가 두 갈래로 실패했다.

1. `tools-check / tools`: `node --test "tools/ci/*.test.mjs"`에서 `tools/ci/gateway-routes.test.mjs:985` 1건 실패, `node tools/ci/gateway-routes.mjs --check`가 5건 실패. `deploy/gateways/gw-fan.routes.yaml`·`gw-ops`·`gw-partner`·`gw-queue`·`gw-scanner`의 머리 계약 sha256이 `a0c559ea72d8e451d0c3a16c8268f71f929c265e43de34ff9df4d5dc0247a37a`로 남았는데, 통합된 OpenAPI의 생성 해시는 `49373fd7e78fb3f45d999449fe38265a2663b985be33a91ae2e134a42c854d09`다. F-02-5·F-06-8이 `docs/api/openapi.yaml`을 고친 뒤 계약·api-client 생성물만 돌리고 게이트웨이 라우트 생성물을 다시 만들지 않은 탓이다.
2. `security-scan / iac-config`: `scan-gate.mjs --tool trivy-config`가 `AWS-0104`(치명 9.5, `infra/stacks/demo/network.tf:80`)를 막았다. 새 데모 D Terraform이 단일 k3s EC2의 보안 그룹에 공개 인터넷 egress(`protocol = "-1"`, `cidr_blocks = ["0.0.0.0/0"]`)를 두었는데, Trivy `aws-ec2-no-public-egress-sgr`은 CIDR `/0` 송신 규칙을 막는다. 데모는 고정 예산(남은 50,000원)으로 NAT 게이트웨이·VPC 끝점을 두지 않고 k3s 설치(`get.k3s.io`)·GHCR 이미지·SSM API로 나가야 하므로, 이 송신은 설계상 받아들일 수밖에 없다. 인라인 Trivy 무시 주석은 금지되어 있고(정적 검사가 막음), `scan-exceptions.json`의 받아들인 결과(근거 ADR + 다시 볼 날)로 남기는 것이 정본 절차다.

## 고칠 방향

1. `node tools/ci/gateway-routes.mjs --write`로 게이트웨이 라우트 생성물 5개를 OpenAPI 현재 해시에 맞춰 다시 만든다.
2. `docs/adr/0469-demo-public-egress-accepted.md`를 더해 데모 D 단일 노드의 공개 송신을 설계로 받아들인 근거(영향·완화·다시 볼 조건)를 적는다. 근거 ADR 본문에 규칙 ID `AWS-0104`를 적는다(scan-gate의 `accepted` 규칙).
3. `tools/ci/scan-exceptions.json`에 `trivy-config` `AWS-0104` `infra/stacks/demo/network.tf` 받아들인 결과 한 줄(adr `ADR-0469`, count 1, createdOn 2026-12-16, reviewOn 2027-12-16)을 더한다.
4. `tools/ci/scan-gate.test.mjs`에 저장소 예외 파일이 이 받아들인 결과를 갖고 근거 ADR이 `AWS-0104`를 적는지 단언하는 시험을 더한다(시험 먼저).

## 리뷰

- **일시**: 2026-12-16 07:08 KST, 세션 `integrate-20261216-wave2-ci-review`, 모델 `deepseek-v4.1-flash`.
- **판정**: 통과. 시험 `tools/ci/scan-gate.test.mjs`의 새 시험이 구현 전 저장소 예외 파일에 `AWS-0104` 받아들인 결과가 없어 1건 실패하는 것을 확인했다. 받아들인 결과는 `scan-gate.mjs`의 정본 규칙(근거 ADR 본문에 규칙 ID 기재, `count`, `createdOn`·`reviewOn` 한도)에 맞고, ADR-0469에 영향·완화·다시 볼 조건을 적는 방향이 맞다. 게이트웨이 라우트는 `node tools/ci/gateway-routes.mjs --write`로만 다시 만들고, 데모 보안 그룹의 인바운드 80·443은 그대로 둔다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-20261216-wave2-ci-plan | deepseek-v4.1-flash | 2026-12-16T07:00+09:00 | 2026-12-16T07:02+09:00 |
| test | integrate-20261216-wave2-ci-test | deepseek-v4.1-flash | 2026-12-16T07:02+09:00 | 2026-12-16T07:05+09:00 |
| review | integrate-20261216-wave2-ci-review | deepseek-v4.1-flash | 2026-12-16T07:05+09:00 | 2026-12-16T07:08+09:00 |
| impl | integrate-20261216-wave2-ci-impl | deepseek-v4.1-flash | 2026-12-16T07:08+09:00 | 2026-12-16T07:15+09:00 |
