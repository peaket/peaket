# F-01-1 · INF-020 ⑩ 진단 증거 버킷(T3 정적 설계). 실제 apply는 T4(소유자 몫)다.
# 정본: docs/infra.md 563행 '진단 증거 통제', docs/observability.md §9 681행 '진단 증거' 행,
# docs/security/secrets-and-keys.md 85행 '진단 증거 KMS 키', ADR-0070 결정 1, F-01-1 계획 §6.
# - 진단 증거 전용 버킷이다. 부정 예매 조사 증거 버킷(docs/infra.md 564행, Object Lock·법적 보존 30일)과
#   공개 감사 체크포인트(7년)·감사 버킷 셋과 다른 자원이다. 14일·30일 태그 수명 주기와 충돌하므로 Object Lock을 켜지 않는다.
# - 수명 주기 규칙은 infra/modules/evidence-bucket/lifecycle.json을 그대로 읽어 싣는다(규칙을 HCL에 다시 적지 않는다).
# - 태그 없는 쓰기(peaket-retention이 standard가 아닌 쓰기)는 버킷 정책이 거부한다. 읽기는 CloudTrail S3 데이터 이벤트로 남긴다(T4 기존 추적에 붙인다).
# - 서비스 역할은 자기 접두사 evidence-collector/*에 쓰기·객체 태그 쓰기만 하고 KMS는 암호화(GenerateDataKey·Encrypt)만 한다.
#   복호화(kms:Decrypt)는 emergency_access_role_arns로 받은 긴급 접근 역할만 한다.

data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

locals {
  account_id  = data.aws_caller_identity.current.account_id
  partition   = data.aws_partition.current.partition
  bucket_name = "${var.name_prefix}-evidence"

  # 수명 주기 규칙 원천(S3 PutBucketLifecycleConfiguration JSON 꼴). 그대로 읽는다.
  lifecycle_rules = jsondecode(file("${path.module}/lifecycle.json")).Rules

  # 키 관리 동작(계정 루트에 맡기는 관리 문). kms:Encrypt·Decrypt·GenerateDataKey는 넣지 않는다.
  key_admin_actions = [
    "kms:CancelKeyDeletion",
    "kms:CreateAlias",
    "kms:DeleteAlias",
    "kms:DescribeKey",
    "kms:DisableKey",
    "kms:DisableKeyRotation",
    "kms:EnableKey",
    "kms:EnableKeyRotation",
    "kms:GetKeyPolicy",
    "kms:GetKeyRotationStatus",
    "kms:ListAliases",
    "kms:ListGrants",
    "kms:ListResourceTags",
    "kms:PutKeyPolicy",
    "kms:RevokeGrant",
    "kms:ScheduleKeyDeletion",
    "kms:TagResource",
    "kms:UntagResource",
    "kms:UpdateAlias",
    "kms:UpdateKeyDescription",
  ]

  # 키 정책: 서비스 역할(증거 수집기)은 암호화만, 긴급 접근 역할은 복호화만.
  evidence_key_statements = concat(
    [
      {
        Sid       = "AccountRootAdministersEvidenceKey"
        Effect    = "Allow"
        Principal = { AWS = "arn:${local.partition}:iam::${local.account_id}:root" }
        Action    = local.key_admin_actions
        Resource  = "*"
      },
      {
        Sid       = "EvidenceCollectorEncryptsOnly"
        Effect    = "Allow"
        Principal = { AWS = aws_iam_role.evidence_collector.arn }
        Action    = ["kms:Encrypt", "kms:GenerateDataKey"]
        Resource  = "*"
      },
    ],
    length(var.emergency_access_role_arns) == 0 ? [] : [
      {
        Sid       = "EmergencyAccessDecryptsOnly"
        Effect    = "Allow"
        Principal = { AWS = var.emergency_access_role_arns }
        Action    = ["kms:Decrypt"]
        Resource  = "*"
      },
    ],
  )

  evidence_key_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = local.evidence_key_statements
  })
}

# --- 전용 KMS 키(대칭 기본값, 자동 회전, 30일 삭제 대기) ---

resource "aws_kms_key" "evidence" {
  description             = "PEAKET diagnostic evidence bucket (SSE-KMS, encrypt-only service role)"
  enable_key_rotation     = true
  deletion_window_in_days = var.kms_deletion_window_in_days
  policy                  = local.evidence_key_policy
  tags                    = merge(var.tags, { Name = "${var.name_prefix}-evidence" })
}

resource "aws_kms_alias" "evidence" {
  name          = "alias/${var.name_prefix}-evidence"
  target_key_id = aws_kms_key.evidence.key_id
}

# --- 진단 증거 S3 버킷(Object Lock 없음, 공개 차단, 버전 관리, SSE-KMS, 버킷 키) ---

resource "aws_s3_bucket" "evidence" {
  bucket              = local.bucket_name
  object_lock_enabled = false
  force_destroy       = false
  tags = merge(var.tags, {
    Name    = local.bucket_name
    Purpose = "진단 증거 저장소(14일 standard·30일 hold 태그 수명 주기, docs/observability.md §9)"
  })
}

resource "aws_s3_bucket_ownership_controls" "evidence" {
  bucket = aws_s3_bucket.evidence.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_versioning" "evidence" {
  bucket = aws_s3_bucket.evidence.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "evidence" {
  bucket = aws_s3_bucket.evidence.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.evidence.arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "evidence" {
  bucket                  = aws_s3_bucket.evidence.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# lifecycle.json을 그대로 옮긴다(standard 14일, hold 30일, 빈 앞머리 정리 1일/1일/삭제 표시).
resource "aws_s3_bucket_lifecycle_configuration" "evidence" {
  bucket = aws_s3_bucket.evidence.id

  dynamic "rule" {
    for_each = local.lifecycle_rules
    content {
      id     = rule.value.ID
      status = rule.value.Status

      filter {
        prefix = try(rule.value.Filter.Prefix, null)

        dynamic "tag" {
          for_each = try(rule.value.Filter.Tag, null) == null ? [] : [try(rule.value.Filter.Tag, {})]
          content {
            key   = tag.value.Key
            value = tag.value.Value
          }
        }
      }

      dynamic "expiration" {
        for_each = try(rule.value.Expiration, null) == null ? [] : [try(rule.value.Expiration, {})]
        content {
          days                         = try(expiration.value.Days, null)
          expired_object_delete_marker = try(expiration.value.ExpiredObjectDeleteMarker, null)
        }
      }

      dynamic "noncurrent_version_expiration" {
        for_each = try(rule.value.NoncurrentVersionExpiration, null) == null ? [] : [try(rule.value.NoncurrentVersionExpiration, {})]
        content {
          noncurrent_days = noncurrent_version_expiration.value.NoncurrentDays
        }
      }

      dynamic "abort_incomplete_multipart_upload" {
        for_each = try(rule.value.AbortIncompleteMultipartUpload, null) == null ? [] : [try(rule.value.AbortIncompleteMultipartUpload, {})]
        content {
          days_after_initiation = abort_incomplete_multipart_upload.value.DaysAfterInitiation
        }
      }
    }
  }

  depends_on = [aws_s3_bucket_versioning.evidence]
}

# --- 버킷 정책: TLS 거부, peaket-retention이 standard가 아닌 쓰기 거부(태그 없는 쓰기 포함) ---

data "aws_iam_policy_document" "evidence" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.evidence.arn, "${aws_s3_bucket.evidence.arn}/*"]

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

  statement {
    sid       = "DenyWriteWithoutRetentionTag"
    effect    = "Deny"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.evidence.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "StringNotEquals"
      variable = "s3:RequestObjectTag/peaket-retention"
      values   = ["standard"]
    }
  }
}

resource "aws_s3_bucket_policy" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  policy = data.aws_iam_policy_document.evidence.json

  depends_on = [aws_s3_bucket_public_access_block.evidence]
}

# --- 증거 수집기 서비스 역할(EKS Pod Identity): 자기 접두사 쓰기·객체 태그 쓰기, KMS 암호화만 ---

data "aws_iam_policy_document" "evidence_collector_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole", "sts:TagSession"]

    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "evidence_collector" {
  name               = "${var.name_prefix}-evidence-collector"
  description        = "PEAKET evidence collector (EKS Pod Identity, diagnostic evidence prefix write only)"
  assume_role_policy = data.aws_iam_policy_document.evidence_collector_assume.json
  tags               = var.tags
}

resource "aws_iam_policy" "evidence_collector" {
  name        = "${var.name_prefix}-evidence-collector"
  description = "Write diagnostic evidence objects and retention tags under evidence-collector/ and encrypt with the evidence key only"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "WriteDiagnosticEvidencePrefix"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.evidence.arn}/evidence-collector/*"
      },
      {
        Sid      = "EncryptDiagnosticEvidenceOnly"
        Effect   = "Allow"
        Action   = ["kms:Encrypt", "kms:GenerateDataKey"]
        Resource = aws_kms_key.evidence.arn
      },
    ]
  })

  tags = var.tags
}

resource "aws_iam_role_policy_attachment" "evidence_collector" {
  role       = aws_iam_role.evidence_collector.name
  policy_arn = aws_iam_policy.evidence_collector.arn
}

# Pod Identity 연결은 EKS 클러스터와 플랫폼 서비스 계정이 준비된 뒤(T4)에만 만든다.
resource "aws_eks_pod_identity_association" "evidence_collector" {
  count = var.enable_pod_identity ? 1 : 0

  cluster_name    = var.cluster_name
  namespace       = var.namespace
  service_account = var.service_account
  role_arn        = aws_iam_role.evidence_collector.arn
  tags            = var.tags

  lifecycle {
    precondition {
      condition     = !var.enable_pod_identity || var.cluster_name != ""
      error_message = "enable_pod_identity가 참이면 cluster_name이 있어야 한다."
    }
  }
}
