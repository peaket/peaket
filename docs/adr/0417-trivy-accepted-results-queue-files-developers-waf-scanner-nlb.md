# ADR-0417: Trivy 설정 검사의 AWS-0011(대기열 파일·개발자 포털 배포에 웹 ACL 없음)과 AWS-0053(스캐너 NLB 공개)은 설계로 받아들인 결과로 둔다

- **상태**: 채택(2026-12-04, 추천 적용). [ADR-0263](0263-external-security-scan-tools-pinned-semgrep-replaced.md) 결정 12의 '받아들인 결과'를 늘린다. 계획 [docs/review/plans/CIFIX-2026-12-04.md](../review/plans/CIFIX-2026-12-04.md) 2.3.
- **관련**: [ADR-0144](0144-edge-load-balancer-shared-fate-separation-and-failure-response.md) 결정 1·3, [ADR-0194](0194-contract-operation-ids-problem-types-closed-requests.md) 결정 4, [ADR-0263](0263-external-security-scan-tools-pinned-semgrep-replaced.md) 결정 12, [docs/infra.md](../infra.md) §4.1 배포 표 developers 행·§9 '배포·경로별 WAF 규칙표', [docs/devops.md](../devops.md) §4.4 '외부 보안 검사 게이트', `tools/ci/scan-exceptions.json`
- **관련 ID**: D-T12, D-T37

## 맥락

- 2026-12-03 합치기 뒤 develop CI(실행 47163735338)의 `security-scan / iac-config`가 Trivy 설정 검사(IaC, 인프라 코드의 설정 실수를 찾는 검사)의 높음 11건으로 막혔다.
  - AWS-0011(CloudFront 배포에 웹 방화벽 WAF가 없음) 2건: `infra/modules/cloudfront-waf/main.tf`의 `queue_files`·`developers` 배포.
  - AWS-0013(시청자 최소 TLS가 낡음) 8건: 같은 파일의 배포 여덟. 값은 이미 `TLSv1.2_2021`인데, Trivy가 `jsondecode(file(...))`로 읽은 값을 풀지 못해 기본값으로 본 것이다. 이 ADR의 대상이 아니고 코드에서 고친다(결정 3).
  - AWS-0053(로드 밸런서가 인터넷에 열림) 1건: `infra/stacks/staging/network.tf`의 스캐너 NLB.
- 셋 가운데 AWS-0011·AWS-0053은 정본이 일부러 정한 모양이다. 대기열 파일 배포에는 웹 ACL을 두지 않는다(ADR-0144 결정 3, infra §9 표 첫 행: 공개 캐시 파일이라 원본 보호는 늘지 않고, 1회 약 2.3억 건의 대기 상태 조회가 모두 과금될 수 있고, IP 단위 속도 제한이 휴대폰 통신사 공유 IP 뒤 사람들을 함께 막는다). 개발자 포털 배포도 두지 않는다(ADR-0194 결정 4, infra §4.1 developers 행: 정적 문서이고 쿠키·요청 머리를 원본에 넘기지 않는다. 정적 검사 D-T37 ①이 `webAcl`이 비었는지 본다). 스캐너 NLB는 공개다(ADR-0144 결정 1 ③: 게이트 스캐너 단말이 CloudFront를 거치지 않고 gw-scanner에 닿는다).
- ADR-0263 결정 12는 고칠 것이 아니라 설계로 받아들인 결과를, 30일 예외를 되풀이하는 대신 `scan-exceptions.json`의 '받아들인 결과' 줄(근거 ADR, 다시 볼 날 1년 [가정] 안, 맞을 결과 수 `count`)로 두게 했다. 판정 도구는 근거 ADR 본문에 그 규칙 ID가 적혀 있어야 받는다. ADR-0144·ADR-0194 본문에는 규칙 ID가 없다.

## 결정

1. **AWS-0011은 받아들인 결과다.** `scan-exceptions.json`에 `tool: trivy-config`, `rule: AWS-0011`, `path: infra/modules/cloudfront-waf/main.tf`, `adr: ADR-0417`, `count: 2`(대기열 파일·개발자 포털 배포 둘), 다시 볼 날 2027-12-04의 줄을 둔다. 까닭 칸에 위 정본 위치와 완화(대기열 파일: 캐시·Origin Shield·S3 대체 원본과 한도 사용률 경보 infra §4.1, 개발자 포털: 정적 S3 원본·쿠키와 머리를 넘기지 않음)를 적는다. 배포가 늘어 웹 ACL 없는 배포가 셋이 되면 `count`를 넘어 다시 막힌다.
2. **AWS-0053은 받아들인 결과다.** 같은 꼴로 `path: infra/stacks/staging/network.tf`, `count: 1`(스캐너 NLB)의 줄을 둔다. 완화는 보안 그룹이 443만 열고, 스캐너 API는 기기 키 DPoP(요청마다 단말 키로 서명해 훔친 토큰만으로는 못 쓰게 하는 방식)로 단말을 확인하는 것이다(network.tf 주석, [docs/features/offline-gate.md](../features/offline-gate.md)의 단말 인증). 운영 스택이 생겨 같은 NLB를 만들면 그 파일의 줄을 따로 더한다.
3. **AWS-0013은 받아들이지 않고 고친다.** `main.tf`의 `minimum_protocol_version`을 계산식 대신 글자 `"TLSv1.2_2021"`로 적는다. 값의 원천은 그대로 `edge-plan.json`이고, 두 값이 같은지는 정적 시험(D-T37, `tools/ci/f09-4-t3.test.mjs`)이 본다.
4. 정본이 바뀌어 그 배포에 웹 ACL을 붙이거나 스캐너 NLB를 사설로 바꾸면 그 줄을 지운다(판정 도구가 쓰이지 않는 줄을 막으므로 지우는 것을 잊지 않는다).

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| 30일 예외(이슈 번호)를 달마다 새로 둔다 | 새 ADR이 없다 | 고칠 일이 없는데 30일마다 갱신만 늘고, 이슈를 공개 저장소에 달마다 연다 | 고르지 않음(ADR-0263 결정 12가 이 경우를 받아들인 결과로 정했다) |
| 두 배포에 웹 ACL을 붙인다 | 검사가 그대로 통과한다 | 정본(ADR-0144 결정 3, infra §9)이 비용·공유 IP 문제로 두지 않기로 했다. 방향을 바꾸는 결정이다 | 고르지 않음 |
| 스캐너 NLB를 사설로 두고 CloudFront를 거치게 한다 | 검사가 통과한다 | 공연 당일 입장 경로의 설계(ADR-0144 결정 1 ③)를 바꾼다 | 고르지 않음 |
| Trivy 실행에서 두 규칙을 끈다 | 줄이 없다 | 다른 배포·로드 밸런서의 실수도 함께 놓친다 | 고르지 않음 |

## 결과와 트레이드오프

- 받아들인 결과 줄은 GIT-0001을 더해 셋이 된다. 1년마다 다시 본다(ADR-0263 결정 12).
- `count`가 규칙·파일마다 결과 수를 묶으므로, 같은 파일에 웹 ACL 없는 배포나 공개 로드 밸런서가 새로 생기면 여전히 막힌다.

## 되돌릴 조건

- 대기열 파일·개발자 포털 배포에 웹 ACL을 붙이기로 정본이 바뀌거나, 스캐너 경로를 CloudFront 뒤로 옮기면 해당 줄과 이 ADR의 그 결정을 거둔다.
