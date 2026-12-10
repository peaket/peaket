# runbook-breakglass 모듈 (비상 런북 운영자 키·Job 권한·감사 앵커)

ops-svc가 멈췄을 때 운영자가 쓰는 비상 런북 Job(`deploy/charts/runbook-job`)의 AWS 쪽 자원을 만든다.
정본은 [docs/security/secrets-and-keys.md](../../../docs/security/secrets-and-keys.md) '비상 런북 운영자 서명 키',
[docs/infra.md](../../../docs/infra.md) §9 '비상 런북 통제', [docs/runbooks/RB-08.md](../../../docs/runbooks/RB-08.md)다.

## 만드는 것

| 자원 | 값 |
| --- | --- |
| 운영자별 KMS 키(`aws_kms_key.operator`) | `ECC_NIST_P256`·`SIGN_VERIFY`·`multi_region = true`, 별칭 `alias/peaket-runbook-operator-<op-key-id>` |
| 도쿄 복제 키·별칭 | `provider = aws.tokyo`, 서울 키를 `primary_key_arn`으로 가리킨다(정책은 원본 복제) |
| 키 정책 | `kms:Sign`은 그 키 ID의 운영자 IAM 역할 하나에만. 관리 문에는 서명 동작이 없다 |
| 감사 버킷 KMS 키(`aws_kms_key.audit`) | 대칭 기본값·`enable_key_rotation = true`·`key_deletion_window_in_days` 삭제 대기, 별칭 `alias/<name_prefix>-audit-anchor`. 정책은 계정 루트 관리·이 지역 S3(`kms:ViaService`)·Job 셋 문장 |
| Job IAM 역할·정책·Pod Identity | 신뢰는 `pods.eks.amazonaws.com`만. S3 `PutObject`·`PutObjectRetention`·`GetObject`를 `<버킷>/runbook/v1/*`에만, KMS `Decrypt`·`DescribeKey`·`GenerateDataKey`를 감사 키 ARN에만 |
| S3 앵커 버킷 | Object Lock 준수 모드 7년, 버전 관리, 공개 차단 넷, `BucketOwnerEnforced`, TLS/삭제 거부 정책, 고객 관리 감사 키로 SSE-KMS(`bucket_key_enabled = true`) |
| CloudTrail(선택) | `cloudtrail_s3_bucket_name`이 있을 때만 다중 리전 추적과 KMS `Sign` 데이터 선택자 |

## 이 묶음이 하지 않은 것

- 실제 `terraform apply`·AWS 계정 작업·EKS 접근 항목·IAM Identity Center 권한 집합 생성·Job 실행·CloudTrail 대조는 **T4**다(미실행).
- 로그 버킷과 그 버킷 정책은 T4 소유자 몫이다. 이 모듈은 추적만 만들고 로그 버킷을 만들지 않는다.
- 교차 계정 서명(RB-37의 비상 접근 계정 역할)은 이 키 정책에 넣지 않았다. 필요하면 후속 결정으로 그 역할을 더한다.

## T4 적용 차례(소유자 몫)

1. `audit_bucket_name`을 정한다. 이미 있는 Object Lock 버킷을 쓰려면 `terraform import`하고, 새 이름이면 그대로 만든다
   (Object Lock은 만든 뒤에 켤 수 없다). `operator_ids`는 `op-key-<임의 값>` 꼴의 가명으로 정한다(사람 이름·계정·이메일 금지).
2. `operator_role_names`에 키 ID마다 그 운영자만 쓰는 IAM 역할 이름을 넣는다. 그 역할만 `kms:Sign`을 받는다.
3. `key_admin_role_names`에 플랫폼 관리 역할을 넣는다(비우면 관리 문이 없다).
4. EKS 클러스터가 있으면 `cluster_name`과 `create_pod_identity_association = true`로 Pod Identity를 켠다.
5. `cloudtrail_s3_bucket_name`이 있을 때만 CloudTrail을 켠다. 로그 버킷 정책은 소유자가 따로 만든다.
6. `terraform plan`을 검토한 뒤 apply한다. 출력의 `audit_bucket_name`·`audit_key_arn`·`job_role_arn`·`operator_key_aliases`를 차트 값과 감사 대조에 쓴다. 앵커 버킷에 이미 있던 객체는 옛 SSE-S3로 남으므로 재암호화(복사) 여부를 정한다.

## 되돌리기

- Pod Identity 연결을 먼저 끄고(`create_pod_identity_association = false`), 차트 Job·ConfigMap을 지운 뒤 KMS 키·버킷을 정리한다.
- Object Lock 버킷은 7년 보존이라 비우거나 지울 수 없다. 잘못 만들었으면 이름을 바꿔 새로 만들고, 옛 버킷은 보존 기간이 끝날 때까지 둔다.
- KMS 키 삭제는 `key_deletion_window_in_days`(7~30일) 예약이다. 삭제 예정이어도 복제 키는 도쿄에 따로 남는다.
