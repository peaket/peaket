# evidence-bucket 모듈 (진단 증거 버킷)

장애 순간에 떠 둔 **진단 증거**(PostgreSQL 세션·잠금·복제 슬롯, Redis `INFO`·`SLOWLOG GET`·`CLIENT LIST`, Node 진단 보고서·힙 스냅샷)를 두는 운영 계정의 전용 S3 버킷과 KMS 키·서비스 역할을 만든다. 정본은 [docs/infra.md](../../../docs/infra.md) 563행 '진단 증거 통제', [docs/observability.md](../../../docs/observability.md) §5 '진단 증거'·§9 681행 '진단 증거' 행, [docs/security/secrets-and-keys.md](../../../docs/security/secrets-and-keys.md) 85행 '진단 증거 KMS 키'이고 결정은 ADR-0070 결정 1이다. 기능 F-01-1, INF-020 ⑩.

## 진단 증거 버킷과 다른 버킷의 차이

- **이 모듈의 버킷(진단 증거)**: `docs/infra.md` 563행·`docs/observability.md` §9 681행. `peaket-retention=standard` 14일 [가정]·`hold` 30일 [가정] 수명 주기, 태그 없는 쓰기(보존 태그가 `standard`가 아닌 쓰기) 거부, 공개 차단·버전 관리·SSE-KMS, 전용 KMS 키의 복호화는 긴급 접근 역할만·서비스 역할은 암호화만. **Object Lock을 켜지 않는다.** 켜면 14일 수명 주기 삭제와 충돌한다.
- **증거 버킷**(`docs/infra.md` 564행): 부정 예매 조사 증거 묶음·외부 게시물 캡처를 두는 별도 버킷이다. S3 Object Lock, 법적 보존(legal hold), 준수 모드 기본 보존 30일 [가정], 파기 작업이 법적 보존을 푸는 절차를 쓴다. 이 모듈이 아니다.
- **공개 감사 체크포인트(7년)·감사 버킷 셋**(`docs/infra.md` 559~560행): 공개 체크포인트 버킷 Object Lock 7년, pgAudit 사본·SBOM 사본·비상 런북 앵커 버킷은 각각 따로다. 이 모듈이 아니다.
- **CloudTrail 로그 버킷**: 추적 로그를 받는 버킷이 아니라, 이 버킷의 읽기를 CloudTrail S3 데이터 이벤트로 남겨 접속기록 월 점검(RB-21)에 넣는다. 기존 조직 추적에 이 버킷의 데이터 선택자를 붙이는 일은 T4 소유자 몫이다.

## 만드는 것

| 자원 | 값 |
| --- | --- |
| `aws_s3_bucket.evidence` | 이름 `<name_prefix>-evidence`, `object_lock_enabled = false`, `force_destroy = false`, `BucketOwnerEnforced` |
| 버전 관리·공개 차단 | `Enabled`, `block_public_acls`·`block_public_policy`·`ignore_public_acls`·`restrict_public_buckets` 모두 true |
| SSE-KMS | `aws:kms` + 전용 `aws_kms_key.evidence`, `bucket_key_enabled = true` |
| 수명 주기(`aws_s3_bucket_lifecycle_configuration.evidence`) | `jsondecode(file("${path.module}/lifecycle.json")).Rules`를 `dynamic "rule"`로 그대로 싣는다(`lifecycle.json`을 고치지 않는다). `standard` 14일·`hold` 30일·빈 앞머리 정리(이전 판 1일·조각 1일·삭제 표시) |
| 버킷 정책(`data.aws_iam_policy_document.evidence`) | TLS가 아닌 요청 거부(`aws:SecureTransport=false`), `peaket-retention`이 `standard`가 아닌 `s3:PutObject` 거부(`StringNotEquals`, 태그 없는 쓰기 포함) |
| 전용 KMS 키(`aws_kms_key.evidence`) | 대칭 기본값·`enable_key_rotation = true`·삭제 대기 `var.kms_deletion_window_in_days`(기본 30). 정책: 계정 루트 관리 동작, 서비스 역할 `kms:Encrypt`·`kms:GenerateDataKey`만, `emergency_access_role_arns`가 있을 때 그 역할에 `kms:Decrypt`만 |
| 서비스 역할(`aws_iam_role.evidence_collector`) | 이름 `<name_prefix>-evidence-collector`, 신뢰는 `pods.eks.amazonaws.com`에 `sts:AssumeRole`·`sts:TagSession`만. 정책: `<버킷>/evidence-collector/*`에 `s3:PutObject`·`s3:PutObjectTagging`, 키 ARN에 `kms:Encrypt`·`kms:GenerateDataKey`만. `kms:Decrypt`·`s3:GetObject`·`s3:DeleteObject`·`s3:*` 없음 |
| Pod Identity 연결(선택) | `enable_pod_identity = true`이고 `cluster_name`이 있을 때만. 기본 네임스페이스 `platform`, 서비스 계정 `evidence-collector` |
| 출력 | `bucket_name`·`bucket_arn`·`kms_key_arn`·`kms_key_alias`·`writer_role_arn`·`writer_role_name`·`pod_identity_association_arn` |

남는 위험: `s3:PutObjectTagging` 권한이 있어 서비스가 자기 객체의 태그를 `hold`로 바꿔 30일 [가정]까지 남길 수 있다(`docs/infra.md` 563행이 남는 위험으로 둔다).

## T4 적용 차례(소유자 몫)

1. 스테이징은 `enable_evidence_bucket = true`로 켠다. 기본은 `false`다(KMS 키 월 비용·실제 apply는 T4).
2. `evidence_emergency_access_role_arns`에 긴급 접근 역할 ARN을 넣는다(없으면 복호화 문을 만들지 않는다). 계정 ID·버킷 ARN 상수는 저장소에 적지 않는다.
3. EKS 클러스터가 있으면 `enable_evidence_pod_identity = true`(스테이징 변수)로 `platform/evidence-collector` 서비스 계정의 Pod Identity 연결을 켠다. 배포 단위는 EKS Pod Identity를 쓰며 IRSA 주석을 두지 않는다.
4. 기존 조직 CloudTrail 추적(또는 별도 추적)에 이 버킷의 S3 데이터 이벤트를 붙이고, 읽기 기록을 접속기록 월 점검(RB-21) 대상에 넣는다.
5. `terraform plan`을 검토한 뒤 apply한다. 출력 `bucket_name`을 환경 값 `diagnose.bucket`에, `writer_role_arn`을 Pod Identity 연결 확인에 쓴다.
6. 되돌리기: Pod Identity 연결을 먼저 끄고(`enable_evidence_pod_identity = false`), 수집기·다른 서비스의 쓰기를 멈춘 뒤 버킷·KMS 키를 정리한다. 버킷에는 `force_destroy = false`가 있어 객체가 남아 있으면 지워지지 않는다.

실제 `terraform apply`·AWS 자원 생성·CloudTrail 데이터 이벤트 연결·Pod Identity 생성은 이 묶음에서 하지 않았다(T4 미실행).
