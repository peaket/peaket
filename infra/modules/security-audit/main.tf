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

resource "aws_iam_policy" "security_audit" {
  name        = "${var.name_prefix}-security-audit"
  description = "Read WAF logs in S3, look up CloudTrail events, decrypt with the WAF log key only"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = var.waf_log_bucket_arns
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = [for arn in var.waf_log_bucket_arns : "${arn}/*"]
      },
      {
        # LookupEvents는 자원 단위 권한을 받지 않는다. aws:RequestedRegion으로 설정한 지역만 읽는다.
        Effect   = "Allow"
        Action   = ["cloudtrail:LookupEvents"]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:RequestedRegion" = var.cloudtrail_regions
          }
        }
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = var.waf_log_kms_key_arns
      },
    ]
  })
  tags = var.tags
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
