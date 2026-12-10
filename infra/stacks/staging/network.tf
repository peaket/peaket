# NLB 셋(docs/infra.md §4 NLB 행, ADR-0144 결정 1). 팬·파트너와 관제는 사설(CloudFront VPC 원본),
# 스캐너만 공개다. 셋 모두 3 가용 영역, 교차 영역 분산, 영역 빼기를 켠다(ADR-0144 결정 4).
# 리스너는 TCP이고 TLS는 게이트웨이가 끝낸다(VPC 원본은 TLS 리스너를 받지 않는다).
# 보안 그룹은 필요한 곳만 연다(ASVS 13.2.4). 80 포트는 어디에도 열지 않는다.

resource "aws_lb" "fan" {
  name                             = "${local.name_prefix}-fan"
  load_balancer_type               = "network"
  internal                         = true
  subnets                          = var.private_subnet_ids
  security_groups                  = [aws_security_group.nlb_fan.id]
  enable_cross_zone_load_balancing = true
  enable_zonal_shift               = true
}

resource "aws_lb" "ops" {
  name                             = "${local.name_prefix}-ops"
  load_balancer_type               = "network"
  internal                         = true
  subnets                          = var.private_subnet_ids
  security_groups                  = [aws_security_group.nlb_ops.id]
  enable_cross_zone_load_balancing = true
  enable_zonal_shift               = true
}

resource "aws_lb" "scanner" {
  name                             = "${local.name_prefix}-scanner"
  load_balancer_type               = "network"
  internal                         = false
  subnets                          = var.public_subnet_ids
  security_groups                  = [aws_security_group.nlb_scanner.id]
  enable_cross_zone_load_balancing = true
  enable_zonal_shift               = true
}

resource "aws_security_group" "nlb_fan" {
  name        = "${local.name_prefix}-nlb-fan"
  description = "PEAKET staging fan/partner NLB (CloudFront VPC origins only)"
  vpc_id      = var.vpc_id
}

resource "aws_security_group" "nlb_ops" {
  name        = "${local.name_prefix}-nlb-ops"
  description = "PEAKET staging ops NLB (CloudFront VPC origins only)"
  vpc_id      = var.vpc_id
}

resource "aws_security_group" "nlb_scanner" {
  name        = "${local.name_prefix}-nlb-scanner"
  description = "PEAKET staging scanner NLB (public, device key DPoP)"
  vpc_id      = var.vpc_id
}

# 사설 NLB 둘은 VPC 대역에서 443만 받는다. CloudFront VPC 원본은 사설 주소로 닿는다.
resource "aws_vpc_security_group_ingress_rule" "fan_443" {
  security_group_id = aws_security_group.nlb_fan.id
  description       = "443 from inside the VPC (CloudFront VPC origin)"
  cidr_ipv4         = var.vpc_cidr_block
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "ops_443" {
  security_group_id = aws_security_group.nlb_ops.id
  description       = "443 from inside the VPC (CloudFront VPC origin)"
  cidr_ipv4         = var.vpc_cidr_block
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

# 공개 스캐너 NLB만 인터넷에서 443을 받는다.
resource "aws_vpc_security_group_ingress_rule" "scanner_443" {
  security_group_id = aws_security_group.nlb_scanner.id
  description       = "443 from scanner devices"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}
