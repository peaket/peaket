# cert-manager가 Route 53 DNS-01로 게이트웨이 인증서를 받는다(docs/infra.md §4 인증서 라이프사이클,
# ADR-0144 결정 9). IAM 역할은 EKS Pod Identity로 `cert-manager` 네임스페이스의 서비스 계정 하나에만 붙고,
# 정책은 호스팅 영역 하나의 레코드 바꾸기와 변경 조회만 허용한다. `route53:*`·`Resource: "*"`는 두지 않는다.
# ClusterIssuer·Certificate는 이 스택이 만들지 않고 `deploy/`의 GitOps가 맡는다(경계).

data "aws_iam_policy_document" "cert_manager_assume" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]

    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "cert_manager" {
  name               = "${local.name_prefix}-cert-manager"
  description        = "PEAKET staging cert-manager (Route 53 DNS-01)"
  assume_role_policy = data.aws_iam_policy_document.cert_manager_assume.json
}

data "aws_iam_policy_document" "cert_manager_route53" {
  statement {
    sid       = "ChangeRecordsInHostedZone"
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = ["arn:aws:route53:::hostedzone/${var.hosted_zone_id}"]
  }

  statement {
    sid       = "ReadChangeStatus"
    actions   = ["route53:GetChange"]
    resources = ["arn:aws:route53:::change/*"]
  }
}

resource "aws_iam_role_policy" "cert_manager" {
  name   = "${local.name_prefix}-cert-manager"
  role   = aws_iam_role.cert_manager.id
  policy = data.aws_iam_policy_document.cert_manager_route53.json
}

resource "aws_eks_pod_identity_association" "cert_manager" {
  count           = var.enable_cert_manager ? 1 : 0
  cluster_name    = var.cluster_name
  namespace       = "cert-manager"
  service_account = "cert-manager"
  role_arn        = aws_iam_role.cert_manager.arn
}

resource "helm_release" "cert_manager" {
  count            = var.enable_cert_manager ? 1 : 0
  name             = "cert-manager"
  repository       = "https://charts.jetstack.io"
  chart            = "cert-manager"
  version          = "v1.21.3"
  namespace        = "cert-manager"
  create_namespace = true

  set = [
    {
      name  = "crds.enabled"
      value = "true"
    },
    {
      name  = "serviceAccount.name"
      value = "cert-manager"
    },
  ]
}
