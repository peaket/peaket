# 스테이징 Terraform 스택(F-09-1)

스테이징 계정에 임시로 띄우는 무대 하나를 Terraform으로 적는다. 무엇을 왜 이렇게 두는지는 정본에 있다. 환경 분리는 [docs/infra.md](../../../docs/infra.md) §3, MSK 설정은 같은 문서 §4의 MSK 행과 [docs/devops.md](../../../docs/devops.md) §9.4, NLB 셋은 docs/infra.md §4의 NLB 행, CloudFront·Route53은 §4.1, 인증서는 §4의 인증서 라이프사이클, 비용 가드레일은 §11이다. 이 안내서는 파일과 적용 방법만 적는다.

**이 스택은 아직 클라우드에 적용하지 않았다.** 자격 증명·원격 상태가 필요한 `terraform plan`·`apply`·`destroy`는 소유자 몫이고, 지금까지 확인한 것은 정적 검사(`fmt`·`validate`·`tools/ci/staging-infra.mjs`)뿐이다.

## 파일

| 파일 | 담는 것 |
| --- | --- |
| `versions.tf` | Terraform `>= 1.11.0, < 2.0.0`, aws 6.74.0·helm 3.3.0(정확한 판, `registry.terraform.io`) |
| `backend.tf` | S3 상태(`staging/terraform.tfstate`, `use_lockfile`, `encrypt`). 버킷·계정은 `-backend-config`로 받는다 |
| `providers.tf` | 서울 기본 제공자, `us_east_1` 별칭(CloudFront 인증서), `default_tags` |
| `variables.tf` | 리전·도메인·VPC·서브넷·클러스터·TTL·예산 메일·스위치 |
| `locals.tf` | `ttl` 만료 시각(`timeadd(timestamp(), var.ttl_hours)`)과 공통 태그 여섯 |
| `budgets.tf` | 태그 필터 `$50` 예산, 계정 전체 `$100` 예산, 80% 실제·100% 예측 알림 |
| `msk.tf` | MSK 사용자 지정 설정 둘(거래·제어, 텔레메트리), 클러스터 셋(6·3·3 브로커), IAM 인증 |
| `network.tf` | NLB 셋(팬·파트너·관제 사설, 스캐너 공개), 보안 그룹과 443 허용 규칙 |
| `edge.tf` | CloudFront VPC 원본, 캐시·원본 요청 정책, 응답 헤더(HSTS·`nosniff`), 배포 하나 |
| `dns.tf` | us-east-1 ACM 인증서(DNS 검증), 검증 레코드, CloudFront 별칭 레코드 |
| `cert-manager.tf` | Route 53 호스팅 영역 하나의 레코드만 바꾸는 IAM 역할, Pod Identity, Helm 릴리스 |
| `karpenter.tf` | Karpenter 노드 IAM 역할·인스턴스 프로파일·EKS 접근 항목, 사설 서브넷·노드 보안 그룹의 `karpenter.sh/discovery` 태그(`var.enable_karpenter` 기본 false) |
| `notify.tf` | F-06-6 알림 메일 발송 모듈 `infra/modules/notify-ses` 호출(SES identity·DKIM·MAIL FROM·DMARC, configuration set `peaket-notify`, KMS 암호화 SNS 결과 토픽·웹훅 구독, 발송 IAM·Pod Identity). `var.enable_notify` 기본 false(KMS 키 월 비용), 켜기는 [런북](../../../docs/runbooks/F-06-6-notify-providers.md) |
| `security-audit.tf` | F-09-6 T1 보안 감사 스캔 IAM 역할·정책·Pod Identity 자리(`infra/modules/security-audit`). `var.enable_security_audit` 기본 false, WAF 로그 버킷 ARN은 F-09-4 T4가 만든 뒤 `terraform.tfvars`에만 적는다 |
| `evidence.tf` | F-01-1·INF-020 ⑩ 진단 증거 버킷·전용 KMS 키·증거 수집기 서비스 역할·Pod Identity 자리(`infra/modules/evidence-bucket`). `var.enable_evidence_bucket` 기본 false(KMS 키 월 비용·T4 apply). 진단 증거 버킷은 14일·30일 태그 수명 주기를 써 Object Lock을 켜지 않으며 조사 증거·감사 버킷과 다르다. 켜기·긴급 접근 역할 ARN·CloudTrail 데이터 이벤트 차례는 `infra/modules/evidence-bucket/README.md` |
| `outputs.tf` | TTL 만료 시각, CloudFront 도메인, NLB 셋, MSK ARN, cert-manager 역할, Karpenter 노드 역할·discovery 태그, 알림 결과 토픽·발송 역할·`notify_env`, 진단 증거 버킷 이름·KMS 키 ARN·수집기 역할 ARN |
| `lock-policy.json` | 제공자 잠금 정책(테라폼 판·허용 호스트·대상 플랫폼·제공자 판) |
| `.terraform.lock.hcl` | 잠금 파일. 아래 '잠금 파일' 참고 |
| `scripts/teardown.mjs` | TTL 정리 스크립트(기본 드라이런, `--yes`와 `PEAKET_STAGING_CONFIRM=destroy` 둘 다 필요) |
| `terraform.tfvars.example` | 변수 예시. `terraform.tfvars`는 커밋하지 않는다 |

## 검사(계정 없이 할 수 있음)

```bash
terraform fmt -check -recursive infra
terraform -chdir=infra/stacks/staging init -backend=false
terraform -chdir=infra/stacks/staging validate
node tools/ci/staging-infra.mjs --check
node --test tools/ci/staging-infra.test.mjs
terraform -chdir=infra/modules/notify-ses init -backend=false
terraform -chdir=infra/modules/notify-ses validate
node --test tools/ci/f06-6-t3.test.mjs
```

`node tools/ci/staging-infra.mjs`(정적 검사기)가 HCL을 읽어 D-T16(`ttl`·정리), D-T46 ①~④(MSK 설정), ASVS 13.2.3(MSK 기본 자격 증명 금지)·13.2.4(NLB 허용 목록)와 나머지 구조 규칙을 본다. Terraform을 부르지 않으므로 CI 밖에서도 돈다.

## 잠금 파일

`lock-policy.json`은 `registry.terraform.io` 하나, 대상 플랫폼 `linux_amd64` 하나, aws 6.74.0·helm 3.3.0을 고정한다. CI(`iac-check.yml`)가 `init -backend=false -lockfile=readonly`와 `validate`를 리눅스에서 돌린다.

`.terraform.lock.hcl`은 `terraform providers lock -platform=linux_amd64 -fs-mirror=<제공자 미러>`로 만들었다. Terraform 1.16.2는 레지스트리에서 바로 잠그면 서명 체크섬 파일(`SHA256SUMS`)에 있는 **모든 플랫폼**의 `zh:` 해시를 담는다(aws 16개). 그래서 `-platform`을 하나만 줘도 `zh:`가 하나가 되지 않는다. 파일시스템 미러로 잠그면 미러가 준 패키지의 내용 해시(`h1:`)만 담기므로, 손으로 해시를 적지 않고도 플랫폼 하나만 가리키는 잠금 파일이 된다. 그 대신 `zh:`(플랫폼 zip 해시)는 없다. 정적 검사기는 `h1` 하나 이상과 `zh` 하나 이하를 받는다.

이 PC(Windows, `windows_amd64`)에서는 잠금 파일이 맞지 않아 `init`·`validate`가 그대로는 실패한다(리눅스 패키지 해시만 있기 때문). 그래서 이 PC에서 확인할 때는 잠금 파일을 잠시 옮겨 두고 `init -backend=false`·`validate`를 돌린 뒤 잠금 파일을 그대로 되돌렸다. 실제 적용·검증은 `hashicorp/terraform:1.16.2`(linux_amd64) 이미지에서 한다.

## 적용 순서(소유자가 승인한 뒤)

1. 상태 버킷을 만든다(버전 관리·KMS 암호화, docs/devops.md §9.1). 버킷 이름은 저장소에 적지 않는다.
2. `terraform init -backend-config="bucket=<버킷>" -backend-config="region=ap-northeast-2"`로 상태를 잇는다.
3. `terraform plan`으로 먼저 확인한다. 계획에 교체(삭제 뒤 생성)가 있으면 소유자가 다시 승인한다.
4. `terraform apply`. 적용 시각 + `var.ttl_hours`(기본 6시간)가 모든 자원의 `ttl` 태그가 된다.
5. 끝나면 `node infra/stacks/staging/scripts/teardown.mjs`로 드라이런을 보고, `--yes`와 `PEAKET_STAGING_CONFIRM=destroy`로 정리한다. 남은 `peaket-portfolio` 태그 자원이 있으면 끝 코드 1이다.

`var.enable_msk`는 기본 `false`다(비용). 측정 창에서만 켠다. `var.enable_cert_manager`도 기본 `false`이고, EKS 클러스터(F-09-8)가 생긴 뒤 `KUBECONFIG`를 둔 자리에서 켠다. `var.web_acl_arns`는 F-09-4가 만든 WAF 웹 ACL ARN을 받는 자리다(이 스택은 규칙표를 만들지 않는다). `var.enable_notify`도 기본 `false`다(결과 토픽 KMS 키 월 비용). 켜면 SNS 웹훅 구독이 '확인 대기'로 남으므로 런북 §3대로 운영자가 확인한다. `var.enable_notify_pod_identity`는 EKS 클러스터가 생긴 뒤 켠다. `var.enable_evidence_bucket`도 기본 `false`다(진단 증거 전용 KMS 키 월 비용·T4 apply). 켤 때는 `evidence_emergency_access_role_arns`를 `terraform.tfvars`에만 적고, EKS 클러스터가 생기면 `var.enable_evidence_pod_identity`를 켠다. 진단 증거 버킷은 Object Lock을 쓰지 않는다.

## 경계

- 배포 여덟의 값 원천, WAF 규칙표, 응답 헤더의 정본 판정은 F-09-4 몫이다(docs/BUILD_ORDER.md). 이 스택은 스테이징 배포 하나와 최소 헤더만 둔다.
- EKS 클러스터·노드 풀·Pod Identity 에이전트는 F-09-8과 소유자 몫이다. 이 스택은 `cluster_name`을 받아 연결만 한다. `karpenter.tf`는 Karpenter가 만드는 **노드**의 IAM 역할·인스턴스 프로파일·접근 항목과 discovery 태그만 만들고, Karpenter 컨트롤러 설치·컨트롤러 IAM은 T4(플랫폼 애드온) 몫이다.
- `var.enable_karpenter`는 기본 `false`다. EKS 클러스터와 노드 보안 그룹이 생긴 뒤 `karpenter_node_security_group_id`를 주고 켠다. NodePool·EC2NodeClass는 `deploy/platform/karpenter/`의 GitOps가 적용한다.
- ClusterIssuer·Certificate는 `deploy/`의 GitOps가 만든다. 이 스택은 IAM 역할과 Helm 릴리스까지다.
- 실제 AWS 호출, `terraform plan`·`apply`·`destroy`, ACM DNS 검증, Route 53 레코드 생성은 아직 미실행이다.
