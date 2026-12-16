# F-01-8·F-01-9 관측 저장소·법정 접속기록 사본 버킷(T3). 실제 apply는 T4다.
# 정본: docs/infra.md §6 'ClickHouse 접속기록 DB'·'S3(아카이브 레이크 및 백업 버킷)', §9, docs/observability.md §7·§9.
# - 하루 사본 버킷은 Object Lock 준수 모드(COMPLIANCE), 버전 관리, SSE-KMS, 공개 차단을 켠다.
# - 쓰기(access-log-export)와 복원(access-log-restore) 역할을 나누고, 삭제는 수명 주기 규칙만 한다.
# - Loki 청크·Tempo 블록 버킷은 앱 보존(30일·336시간)이 지운 뒤의 안전망 수명 주기만 둔다.
# 비용 때문에 기본 false다. 측정 창에서만 켠다(ADR-0393 T3: 코드만 준비, 실제 자원 생성 없음).

locals {
  observability_storage_enabled = var.enable_observability_storage
  observability_buckets = local.observability_storage_enabled ? {
    loki = {
      name    = var.loki_bucket_name
      purpose = "Loki chunks/index (docs/observability.md §9 정형 로그 30일)"
    }
    tempo = {
      name    = var.tempo_bucket_name
      purpose = "Tempo traces/blocks (docs/observability.md §9 분산 트레이스 336시간)"
    }
    pyroscope = {
      name    = var.pyroscope_bucket_name
      purpose = "Pyroscope profiles (docs/observability.md §9 런타임 프로파일 7일)"
    }
  } : {}
}

resource "aws_kms_key" "observability" {
  count = local.observability_storage_enabled ? 1 : 0

  description             = "PEAKET observability S3 buckets (Loki/Tempo/Pyroscope/access-log copy)"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = merge(local.common_tags, { Name = "${local.name_prefix}-observability" })
}

resource "aws_kms_alias" "observability" {
  count = local.observability_storage_enabled ? 1 : 0

  name          = "alias/${local.name_prefix}-observability"
  target_key_id = aws_kms_key.observability[0].key_id
}

# --- Loki·Tempo 버킷 ---

resource "aws_s3_bucket" "observability" {
  for_each = local.observability_buckets

  bucket        = each.value.name
  force_destroy = false
  tags = merge(local.common_tags, {
    Name    = each.value.name
    Purpose = each.value.purpose
  })
}

resource "aws_s3_bucket_versioning" "observability" {
  for_each = aws_s3_bucket.observability

  bucket = each.value.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "observability" {
  for_each = aws_s3_bucket.observability

  bucket = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.observability[0].arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "observability" {
  for_each = aws_s3_bucket.observability

  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "observability" {
  for_each = aws_s3_bucket.observability

  bucket = each.value.id
  rule {
    id     = "observability-safety-net"
    status = "Enabled"
    filter {}
    # 앱 보존(Loki 30일·Tempo 336시간)이 먼저 지운다. 이 규칙은 앱이 멈춘 뒤의 안전망이다.
    expiration {
      days = 90
    }
    noncurrent_version_expiration {
      noncurrent_days = 7
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

data "aws_iam_policy_document" "observability_buckets" {
  for_each = aws_s3_bucket.observability

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [each.value.arn, "${each.value.arn}/*"]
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
}

resource "aws_s3_bucket_policy" "observability" {
  for_each = aws_s3_bucket.observability

  bucket = each.value.id
  policy = data.aws_iam_policy_document.observability_buckets[each.key].json
}

# --- 법정 접속기록 하루 사본 버킷(Object Lock 준수 모드) ---

resource "aws_s3_bucket" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket              = var.access_log_copy_bucket_name
  object_lock_enabled = true
  force_destroy       = false
  tags = merge(local.common_tags, {
    Name    = var.access_log_copy_bucket_name
    Purpose = "법정 접속기록 하루 사본 (docs/infra.md §6, RB-38)"
  })
}

resource "aws_s3_bucket_versioning" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket = aws_s3_bucket.access_log_copy[0].id
  versioning_configuration {
    status = "Enabled"
  }
}

# Object Lock은 켜면 끄지 못한다. 기본 보존은 3개월+7일(P3M7D), 준수 모드다.
# Terraform 수명 주기는 일(day) 단위라 97일로 적는다(3개월을 90일로 본 값 + 7일).
resource "aws_s3_bucket_object_lock_configuration" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket = aws_s3_bucket.access_log_copy[0].id
  rule {
    default_retention {
      mode = "COMPLIANCE"
      days = 97
    }
  }
  depends_on = [aws_s3_bucket_versioning.access_log_copy]
}

resource "aws_s3_bucket_server_side_encryption_configuration" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket = aws_s3_bucket.access_log_copy[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.observability[0].arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket                  = aws_s3_bucket.access_log_copy[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket = aws_s3_bucket.access_log_copy[0].id
  rule {
    id     = "access-log-copy-expire"
    status = "Enabled"
    filter {}
    # COMPLIANCE 보존(97일)이 끝난 뒤에만 지운다. 그 전에는 Object Lock이 막는다.
    expiration {
      days = 97
    }
    noncurrent_version_expiration {
      noncurrent_days = 1
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

data "aws_iam_policy_document" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.access_log_copy[0].arn, "${aws_s3_bucket.access_log_copy[0].arn}/*"]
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
    sid       = "DenyUnencryptedPut"
    effect    = "Deny"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.access_log_copy[0].arn}/access_log/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "StringNotEquals"
      variable = "s3:x-amz-server-side-encryption"
      values   = ["aws:kms"]
    }
  }

  # API로 지우지 못하게 한다. 파기는 수명 주기 규칙(위)과 Object Lock 보존이 끝난 뒤에만 일어난다.
  statement {
    sid       = "DenyDeleteOutsideLifecycle"
    effect    = "Deny"
    actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]
    resources = ["${aws_s3_bucket.access_log_copy[0].arn}/access_log/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
  }

  statement {
    sid       = "AllowExportPut"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:PutObjectRetention"]
    resources = ["${aws_s3_bucket.access_log_copy[0].arn}/access_log/*"]
    principals {
      type        = "AWS"
      identifiers = [aws_iam_role.access_log_export[0].arn]
    }
  }

  statement {
    sid       = "AllowRestoreGet"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:GetObjectVersion"]
    resources = ["${aws_s3_bucket.access_log_copy[0].arn}/access_log/*"]
    principals {
      type        = "AWS"
      identifiers = [aws_iam_role.access_log_restore[0].arn]
    }
  }
}

resource "aws_s3_bucket_policy" "access_log_copy" {
  count = local.observability_storage_enabled ? 1 : 0

  bucket = aws_s3_bucket.access_log_copy[0].id
  policy = data.aws_iam_policy_document.access_log_copy[0].json
}

# --- EKS Pod Identity 역할(쓰기·복원 분리) ---

data "aws_iam_policy_document" "pod_identity_assume" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "access_log_export" {
  count = local.observability_storage_enabled ? 1 : 0

  name               = "${local.name_prefix}-access-log-export"
  assume_role_policy = data.aws_iam_policy_document.pod_identity_assume.json
  tags               = merge(local.common_tags, { Name = "${local.name_prefix}-access-log-export" })
}

resource "aws_iam_role_policy" "access_log_export" {
  count = local.observability_storage_enabled ? 1 : 0

  name = "access-log-export"
  role = aws_iam_role.access_log_export[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:PutObjectRetention"]
        Resource = "${aws_s3_bucket.access_log_copy[0].arn}/access_log/*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey", "kms:Encrypt"]
        Resource = aws_kms_key.observability[0].arn
      }
    ]
  })
}

resource "aws_iam_role" "access_log_restore" {
  count = local.observability_storage_enabled ? 1 : 0

  name               = "${local.name_prefix}-access-log-restore"
  assume_role_policy = data.aws_iam_policy_document.pod_identity_assume.json
  tags               = merge(local.common_tags, { Name = "${local.name_prefix}-access-log-restore" })
}

resource "aws_iam_role_policy" "access_log_restore" {
  count = local.observability_storage_enabled ? 1 : 0

  name = "access-log-restore"
  role = aws_iam_role.access_log_restore[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:GetObjectVersion"]
        Resource = "${aws_s3_bucket.access_log_copy[0].arn}/access_log/*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = aws_kms_key.observability[0].arn
      }
    ]
  })
}
