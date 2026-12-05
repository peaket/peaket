# F-09-6-t1 보안 감사 스캔 역할(T1). 정본: docs/review/plans/F-09-6-t1.md §5.4, ADR-0441 결정 2·3·7.
# 이 모듈은 IAM 역할·정책과 Pod Identity 연결 자리만 만든다. 실제 버킷·추적·KMS 키·CronJob 활성화는 T4다.
# WAF 로그는 S3에서 읽고(s3:ListBucket·s3:GetObject), CloudTrail은 LookupEvents로 읽으며,
# WAF 로그 버킷이 SSE-KMS면 그 키로만 복호화한다. 쓰기·삭제·iam 동작은 없다.

data "aws_iam_policy_document" "security_audit_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "security_audit" {
  name               = "${var.name_prefix}-security-audit"
  description        = "PEAKET security audit scan: WAF S3 logs and CloudTrail LookupEvents (read only)"
  assume_role_policy = data.aws_iam_policy_document.security_audit_assume.json
  tags               = var.tags
}

data "aws_iam_policy_document" "security_audit" {
  # 목록이 비면 그 권한 문장 자체를 만들지 않는다. IAM 신원 정책의 Resource는 빈 목록이면
  # MalformedPolicyDocument가 되므로, 빈 S3·KMS 문장을 넣지 않고 LookupEvents 문장만 남긴다.
  dynamic "statement" {
    for_each = length(var.waf_log_bucket_arns) > 0 ? [1] : []
    content {
      effect    = "Allow"
      actions   = ["s3:ListBucket"]
      resources = var.waf_log_bucket_arns
    }
  }

  dynamic "statement" {
    for_each = length(var.waf_log_bucket_arns) > 0 ? [1] : []
    content {
      effect    = "Allow"
      actions   = ["s3:GetObject"]
      resources = [for arn in var.waf_log_bucket_arns : "${arn}/*"]
    }
  }

  statement {
    # LookupEvents는 자원 단위 권한을 받지 않는다. aws:RequestedRegion으로 설정한 지역만 읽는다.
    effect    = "Allow"
    actions   = ["cloudtrail:LookupEvents"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestedRegion"
      values   = var.cloudtrail_regions
    }
  }

  dynamic "statement" {
    for_each = length(var.waf_log_kms_key_arns) > 0 ? [1] : []
    content {
      effect    = "Allow"
      actions   = ["kms:Decrypt"]
      resources = var.waf_log_kms_key_arns
    }
  }
}

resource "aws_iam_policy" "security_audit" {
  name        = "${var.name_prefix}-security-audit"
  description = "Read WAF logs in S3, look up CloudTrail events, decrypt with the WAF log key only"
  policy      = data.aws_iam_policy_document.security_audit.json
  tags        = var.tags
}

resource "aws_iam_role_policy_attachment" "security_audit" {
  role       = aws_iam_role.security_audit.name
  policy_arn = aws_iam_policy.security_audit.arn
}

# Pod Identity 연결은 EKS 클러스터와 서비스 계정이 준비된 뒤(T4)에만 만든다.
resource "aws_eks_pod_identity_association" "security_audit" {
  count           = var.enable_pod_identity ? 1 : 0
  cluster_name    = var.cluster_name
  namespace       = var.namespace
  service_account = var.service_account
  role_arn        = aws_iam_role.security_audit.arn
  tags            = var.tags
}
