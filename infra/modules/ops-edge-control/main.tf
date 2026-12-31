# 관제가 엣지(CDN과 앞단 방화벽)를 바꾸는 권한(RC-05, 시험 C-T58). 정본: docs/features/control-tower.md §5 'AWS WAF API' 행, docs/infra.md §9, ADR-0162·0349 결정 9.
# 관제용 IP 집합 둘(IPv4·IPv6)을 만들고, 그 둘과 대기열 파일 배포 하나만 바꾸는 정책 문서를 낸다. 다른 IP 집합·웹 ACL·배포·IAM은 바꾸지 못한다.
# WAF(CLOUDFRONT 범위)는 us-east-1에서만 만들 수 있다. 이 모듈을 부르는 스택은 us-east-1 provider를 넘긴다.
# ops-svc의 정책은 문서만 낸다(outputs.tf). 워크로드 역할에 붙이는 일은 스택 몫이다(edge-flag-writer와 같다). 실제 적용은 T4다.
# 웹 ACL이 이 IP 집합을 보고 막는 규칙은 아직 없다. 명령 4의 실제 전송을 이을 때 cloudfront-waf 모듈에 함께 더한다.

locals {
  ip_set_versions = { v4 = "IPV4", v6 = "IPV6" }
  ip_set_arns     = [for set in aws_wafv2_ip_set.ops_block : set.arn]
}

# 주소 목록은 관제 명령과 만료 정리 작업이 바꾼다. Terraform이 되돌리지 않게 비교에서 뺀다
resource "aws_wafv2_ip_set" "ops_block" {
  for_each           = local.ip_set_versions
  name               = "${var.name_prefix}-ops-block-${each.key}"
  description        = "PEAKET ops command 4 temporary blocks (${each.value})"
  scope              = "CLOUDFRONT"
  ip_address_version = each.value
  addresses          = []
  tags               = var.tags

  lifecycle {
    ignore_changes = [addresses]
  }
}

data "aws_iam_policy_document" "ip_sets" {
  statement {
    effect    = "Allow"
    actions   = ["wafv2:GetIPSet", "wafv2:UpdateIPSet"]
    resources = local.ip_set_arns
  }
}

data "aws_iam_policy_document" "ops_svc" {
  source_policy_documents = [data.aws_iam_policy_document.ip_sets.json]

  # 명령 6이 바꾸는 대기열 파일 배포 하나
  statement {
    effect    = "Allow"
    actions   = ["cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution"]
    resources = [var.queue_files_distribution_arn]
  }
}

# 만료 차단 정리 작업의 역할. ops-svc와 서비스 계정이 다르고 IP 집합 둘만 바꾼다
data "aws_iam_policy_document" "expirer_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "expirer" {
  name               = "${var.name_prefix}-waf-block-expirer"
  description        = "PEAKET expired WAF block cleanup: two ops IP sets only"
  assume_role_policy = data.aws_iam_policy_document.expirer_assume.json
  tags               = var.tags
}

resource "aws_iam_role_policy" "expirer" {
  name   = "ops-ip-sets"
  role   = aws_iam_role.expirer.id
  policy = data.aws_iam_policy_document.ip_sets.json
}

# Pod Identity 연결은 EKS 클러스터와 서비스 계정이 준비된 뒤(T4)에만 만든다.
resource "aws_eks_pod_identity_association" "expirer" {
  count           = var.enable_pod_identity ? 1 : 0
  region          = var.cluster_region
  cluster_name    = var.cluster_name
  namespace       = var.namespace
  service_account = var.service_account
  role_arn        = aws_iam_role.expirer.arn
  tags            = var.tags
}
