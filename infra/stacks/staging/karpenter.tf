# Karpenter가 만드는 노드의 IAM 역할·인스턴스 프로파일·EKS 접근 항목과 discovery 태그(F-09-10, OPS-430).
# `deploy/platform/karpenter/ec2nodeclass.yaml`의 EC2NodeClass `default`가 이 역할과 태그를 가리킨다.
# - 이 스택은 노드 쪽 AWS 계정 자원만 만든다. Karpenter 컨트롤러 설치·컨트롤러 IAM은 T4(플랫폼 애드온) 몫이다.
# - `var.enable_karpenter`가 기본 false라 실제 AWS 자원은 만들지 않는다(T4에서 켠다).
# - 서브넷·보안 그룹은 EKS 스택(F-09-8)이 만든 것을 받아 `karpenter.sh/discovery` 태그만 붙인다.
#   태그 값은 EC2NodeClass의 subnetSelectorTerms·securityGroupSelectorTerms와 같아야 한다.

data "aws_iam_policy_document" "karpenter_node_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "karpenter_node" {
  count              = var.enable_karpenter ? 1 : 0
  name               = "${local.name_prefix}-karpenter-node"
  description        = "PEAKET staging Karpenter node role"
  assume_role_policy = data.aws_iam_policy_document.karpenter_node_assume.json
}

# EKS 노드가 갖는 기본 관리형 정책 넷. 노드가 스스로 클러스터에 붙고, VPC CNI·ECR·SSM을 쓴다.
resource "aws_iam_role_policy_attachment" "karpenter_node_worker" {
  count      = var.enable_karpenter ? 1 : 0
  role       = aws_iam_role.karpenter_node[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSWorkerNodePolicy"
}

resource "aws_iam_role_policy_attachment" "karpenter_node_cni" {
  count      = var.enable_karpenter ? 1 : 0
  role       = aws_iam_role.karpenter_node[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKS_CNI_Policy"
}

resource "aws_iam_role_policy_attachment" "karpenter_node_ecr" {
  count      = var.enable_karpenter ? 1 : 0
  role       = aws_iam_role.karpenter_node[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

resource "aws_iam_role_policy_attachment" "karpenter_node_ssm" {
  count      = var.enable_karpenter ? 1 : 0
  role       = aws_iam_role.karpenter_node[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "karpenter_node" {
  count = var.enable_karpenter ? 1 : 0
  name  = "${local.name_prefix}-karpenter-node"
  role  = aws_iam_role.karpenter_node[0].name
}

# 노드 역할이 클러스터에 붙을 수 있게 접근 항목을 만든다. `type = EC2_LINUX`는 Karpenter가 만드는
# 리눅스 노드의 기본값이다. EKS 클러스터가 없으면 이 자원은 plan 단계에서 실패한다(T4).
resource "aws_eks_access_entry" "karpenter_node" {
  count         = var.enable_karpenter ? 1 : 0
  cluster_name  = var.cluster_name
  principal_arn = aws_iam_role.karpenter_node[0].arn
  type          = "EC2_LINUX"
}

# Karpenter가 서브넷을 찾는 태그. EC2NodeClass의 subnetSelectorTerms와 같은 값이다.
resource "aws_ec2_tag" "karpenter_subnet" {
  for_each    = var.enable_karpenter ? toset(var.private_subnet_ids) : toset([])
  resource_id = each.value
  key         = "karpenter.sh/discovery"
  value       = local.name_prefix
}

# EKS 클러스터의 노드 보안 그룹을 받았을 때만 태그를 붙인다. 비워 두면 EC2NodeClass가
# 보안 그룹을 찾지 못해 노드를 만들지 못한다. 값은 EKS 스택(F-09-8)의 출력에서 온다.
resource "aws_ec2_tag" "karpenter_node_security_group" {
  count       = var.enable_karpenter && var.karpenter_node_security_group_id != "" ? 1 : 0
  resource_id = var.karpenter_node_security_group_id
  key         = "karpenter.sh/discovery"
  value       = local.name_prefix
}
