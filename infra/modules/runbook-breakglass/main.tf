# F-02-7-t3 비상 런북의 KMS 키·별칭·도쿄 복제, Job IAM 역할·Pod Identity, S3 Object Lock 앵커 버킷·정책.
# 정본: docs/security/secrets-and-keys.md '비상 런북 운영자 서명 키'(ECC P-256·SIGN_VERIFY·다중 리전·2년),
# docs/infra.md §9 '비상 런북 통제', ADR-0053 결정 11(운영자별 서명 키), ADR-0366 결정 8(Object Lock 7년),
# ADR-0443(EC 비대칭 키)·ADR-0449(T1 로컬 구현 뒤 T3 정적 몫).
# 실제 apply·키 생성 확인·Job 실행·CloudTrail 대조는 T4(소유자 몫)이고 이 모듈은 정적 검사까지만 확인한다.

data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

# 감사 키 정책의 kms:ViaService는 이 모듈을 적용하는 지역을 따른다(.name은 낡은 이름이라 .region을 쓴다)
data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition

  # Object Lock은 버킷을 만든 뒤에 켤 수 없다. 이미 있는 버킷을 쓰려면 audit_bucket_name을 주고 import한다(T4)
  audit_bucket_name = var.audit_bucket_name == "" ? "${var.name_prefix}-audit-anchor" : var.audit_bucket_name

  # 키 정책 관리 동작. kms:* 대신 관리 동작만 적어 관리 역할이 이 키로 서명하지 못하게 한다.
  # 서명은 아래 OperatorSignsRunbookBundles 문 하나뿐이고 관리 문에는 넣지 않는다.
  operator_key_admin_actions = [
    "kms:CancelKeyDeletion",
    "kms:CreateAlias",
    "kms:CreateGrant",
    "kms:DeleteAlias",
    "kms:DescribeKey",
    "kms:DisableKey",
    "kms:EnableKey",
    "kms:GetKeyPolicy",
    "kms:GetKeyRotationStatus",
    "kms:ListGrants",
    "kms:PutKeyPolicy",
    "kms:ReplicateKey",
    "kms:RevokeGrant",
    "kms:ScheduleKeyDeletion",
    "kms:TagResource",
    "kms:UntagResource",
    "kms:UpdateAlias",
    "kms:UpdatePrimaryRegion",
  ]

  # 관리 문은 key_admin_role_names가 있을 때만 만든다(빈 목록이면 정책에 문장을 넣지 않는다)
  operator_key_admin_statements = length(var.key_admin_role_names) == 0 ? [] : [
    {
      Sid    = "PlatformKeyAdministration"
      Effect = "Allow"
      Principal = {
        AWS = [for role in var.key_admin_role_names : "arn:${local.partition}:iam::${local.account_id}:role/${role}"]
      }
      Action   = local.operator_key_admin_actions
      Resource = "*"
    },
  ]

  # 운영자 키마다의 키 정책. 서명 문의 주체는 그 키 ID의 운영자 역할 ARN 하나뿐이다.
  # 서명 동작 외의 KMS 동작(Encrypt·Decrypt·GenerateDataKey 등)은 넣지 않는다.
  operator_key_policies = {
    for id in var.operator_ids : id => jsonencode({
      Version = "2012-10-17"
      Statement = concat(
        [
          {
            Sid    = "OperatorSignsRunbookBundles"
            Effect = "Allow"
            Principal = {
              AWS = ["arn:${local.partition}:iam::${local.account_id}:role/${var.operator_role_names[id]}"]
            }
            Action   = ["kms:Sign"]
            Resource = "*"
          },
        ],
        local.operator_key_admin_statements,
      )
    })
  }

  # 감사 앵커 버킷의 고객 관리 키 정책. 계정 루트 관리, 이 지역 S3(kms:ViaService), Job 셋 문장뿐이다.
  # 서명 동작(kms:Sign)은 넣지 않는다. 키를 지우면 7년 Object Lock 객체를 읽을 수 없으므로 관리 문은 루트에만 둔다.
  audit_key_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AccountRootAdministersAuditKey"
        Effect = "Allow"
        Principal = {
          AWS = "arn:${local.partition}:iam::${local.account_id}:root"
        }
        Action   = "kms:*"
        Resource = "*"
      },
      {
        Sid    = "S3UsesAuditKeyForRunbookAnchor"
        Effect = "Allow"
        Principal = {
          Service = "s3.amazonaws.com"
        }
        Action = [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:GenerateDataKey",
          "kms:DescribeKey",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "kms:ViaService" = "s3.${data.aws_region.current.region}.amazonaws.com"
          }
        }
      },
      {
        Sid    = "RunbookJobUsesAuditKey"
        Effect = "Allow"
        Principal = {
          AWS = aws_iam_role.job.arn
        }
        Action = [
          "kms:Decrypt",
          "kms:DescribeKey",
          "kms:GenerateDataKey",
        ]
        Resource = "*"
      },
    ]
  })
}

# --- 운영자별 서명 키: ECC_NIST_P256·SIGN_VERIFY·다중 리전. 비대칭 키라 자동 교체 설정은 두지 않는다 ---

resource "aws_kms_key" "operator" {
  for_each = toset(var.operator_ids)

  description              = "PEAKET runbook operator ${each.key}"
  customer_master_key_spec = "ECC_NIST_P256"
  key_usage                = "SIGN_VERIFY"
  multi_region             = true
  deletion_window_in_days  = var.key_deletion_window_in_days
  policy                   = local.operator_key_policies[each.key]
  tags                     = var.tags
}

resource "aws_kms_alias" "operator" {
  for_each = toset(var.operator_ids)

  name          = "alias/peaket-runbook-operator-${each.key}"
  target_key_id = aws_kms_key.operator[each.key].key_id
}

# 도쿄 복제 키. 서울 KMS가 응답하지 않을 때 같은 5분 창 안에서 서명한다(RB-08 §6). 정책은 원본에서 복제된다
resource "aws_kms_replica_key" "operator" {
  provider = aws.tokyo
  for_each = toset(var.operator_ids)

  description             = "PEAKET runbook operator ${each.key} (Tokyo replica)"
  primary_key_arn         = aws_kms_key.operator[each.key].arn
  deletion_window_in_days = var.key_deletion_window_in_days
  tags                    = var.tags
}

resource "aws_kms_alias" "operator_replica" {
  provider = aws.tokyo
  for_each = toset(var.operator_ids)

  name          = "alias/peaket-runbook-operator-${each.key}"
  target_key_id = aws_kms_replica_key.operator[each.key].key_id
}

# --- 감사 앵커 버킷의 고객 관리 키: 대칭 기본값·자동 회전·30일 삭제 대기(Trivy AWS-0132 고침) ---

resource "aws_kms_key" "audit" {
  description             = "PEAKET runbook audit anchor bucket (SSE-KMS)"
  enable_key_rotation     = true
  deletion_window_in_days = var.key_deletion_window_in_days
  policy                  = local.audit_key_policy
  tags                    = var.tags
}

resource "aws_kms_alias" "audit" {
  name          = "alias/${var.name_prefix}-audit-anchor"
  target_key_id = aws_kms_key.audit.key_id
}

# --- Job IAM 역할: EKS Pod Identity(pods.eks.amazonaws.com)만 믿고, 앵커 버킷의 runbook/v1/ 접두사만 다룬다 ---

data "aws_iam_policy_document" "job_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole", "sts:TagSession"]

    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "job" {
  name               = "${var.name_prefix}-runbook-job"
  description        = "PEAKET break-glass runbook Job (EKS Pod Identity, Object Lock anchor prefix only)"
  assume_role_policy = data.aws_iam_policy_document.job_assume.json
  tags               = var.tags
}

resource "aws_iam_policy" "job" {
  name        = "${var.name_prefix}-runbook-job"
  description = "Write runbook bundles and results under runbook/v1 in the Object Lock anchor bucket only"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "AnchorRunbookBundlesAndResults"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:PutObjectRetention", "s3:GetObject"]
        Resource = "${aws_s3_bucket.audit.arn}/runbook/v1/*"
      },
      {
        Sid      = "AnchorBucketAuditKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = aws_kms_key.audit.arn
      },
    ]
  })

  tags = var.tags
}

resource "aws_iam_role_policy_attachment" "job" {
  role       = aws_iam_role.job.name
  policy_arn = aws_iam_policy.job.arn
}

# EKS 클러스터와 네임스페이스가 생긴 뒤(T4)에만 켠다. 켜려면 cluster_name이 있어야 한다
resource "aws_eks_pod_identity_association" "job" {
  count = var.create_pod_identity_association ? 1 : 0

  cluster_name    = var.cluster_name
  namespace       = "ops-breakglass"
  service_account = "ops-breakglass"
  role_arn        = aws_iam_role.job.arn
  tags            = var.tags

  lifecycle {
    precondition {
      condition     = !var.create_pod_identity_association || var.cluster_name != ""
      error_message = "create_pod_identity_association이 참이면 cluster_name이 있어야 한다."
    }
  }
}

# --- S3 Object Lock 앵커 버킷: 버전 관리·준수 모드 7년·공개 차단·TLS/삭제 거부 ---

resource "aws_s3_bucket" "audit" {
  bucket              = local.audit_bucket_name
  object_lock_enabled = true
  force_destroy       = false
  tags                = var.tags
}

resource "aws_s3_bucket_versioning" "audit" {
  bucket = aws_s3_bucket.audit.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_object_lock_configuration" "audit" {
  bucket = aws_s3_bucket.audit.id

  rule {
    default_retention {
      mode  = "COMPLIANCE"
      years = 7
    }
  }
}

resource "aws_s3_bucket_public_access_block" "audit" {
  bucket                  = aws_s3_bucket.audit.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "audit" {
  bucket = aws_s3_bucket.audit.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# 새 객체를 감사 키로 암호화한다(SSE-KMS). 버킷 키로 KMS 호출을 줄이고, 기존 객체 재암호화는 T4 소유자 몫이다
resource "aws_s3_bucket_server_side_encryption_configuration" "audit" {
  bucket = aws_s3_bucket.audit.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.audit.arn
    }
    bucket_key_enabled = true
  }
}

data "aws_iam_policy_document" "audit_bucket" {
  # TLS가 아닌 요청은 모두 거부한다
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.audit.arn, "${aws_s3_bucket.audit.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }

  # Object Lock 준수 모드 객체의 삭제·보존 우회는 누구도 하지 못한다(버킷 정책으로 한 번 더 막는다)
  statement {
    sid       = "DenyDeletionAndGovernanceBypass"
    effect    = "Deny"
    actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion", "s3:BypassGovernanceRetention"]
    resources = [aws_s3_bucket.audit.arn, "${aws_s3_bucket.audit.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }
  }

  # 쓰기·읽기는 Job 역할 하나, runbook/v1/ 접두사 하나뿐이다
  statement {
    sid       = "JobWritesRunbookBundles"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:PutObjectRetention", "s3:GetObject"]
    resources = ["${aws_s3_bucket.audit.arn}/runbook/v1/*"]

    principals {
      type        = "AWS"
      identifiers = [aws_iam_role.job.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "audit" {
  bucket = aws_s3_bucket.audit.id
  policy = data.aws_iam_policy_document.audit_bucket.json
}
