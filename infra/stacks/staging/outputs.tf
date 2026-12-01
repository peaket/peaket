output "ttl_expires_at" {
  description = "이 스택의 TTL 만료 시각(적용 시각 + var.ttl_hours). 정리 스크립트가 읽는다"
  value       = local.ttl_expires_at
}

output "common_tags" {
  description = "모든 자원에 붙는 태그(정리 스크립트의 `peaket-portfolio` 표지 포함)"
  value       = local.common_tags
}

output "cloudfront_domain_name" {
  description = "스테이징 CloudFront 배포의 도메인 이름"
  value       = aws_cloudfront_distribution.edge.domain_name
}

output "acm_certificate_arn" {
  description = "us-east-1 ACM 인증서 ARN(검증 완료)"
  value       = aws_acm_certificate_validation.edge.certificate_arn
}

output "nlb_dns_names" {
  description = "NLB 셋의 DNS 이름(팬·파트너, 관제, 스캐너)"
  value = {
    fan     = aws_lb.fan.dns_name
    ops     = aws_lb.ops.dns_name
    scanner = aws_lb.scanner.dns_name
  }
}

output "msk_cluster_arns" {
  description = "MSK 클러스터 셋의 ARN(var.enable_msk=false면 null)"
  value = {
    trading       = one(aws_msk_cluster.trading[*].arn)
    telemetry     = one(aws_msk_cluster.telemetry[*].arn)
    observability = one(aws_msk_cluster.observability[*].arn)
  }
}

output "cert_manager_role_arn" {
  description = "cert-manager가 맡는 IAM 역할 ARN(ClusterIssuer가 참조한다)"
  value       = aws_iam_role.cert_manager.arn
}

output "karpenter_node_role_name" {
  description = "Karpenter EC2NodeClass가 가리키는 노드 IAM 역할 이름(var.enable_karpenter=false면 null)"
  value       = one(aws_iam_role.karpenter_node[*].name)
}

output "karpenter_instance_profile_name" {
  description = "Karpenter 노드 인스턴스 프로파일 이름(var.enable_karpenter=false면 null)"
  value       = one(aws_iam_instance_profile.karpenter_node[*].name)
}

output "karpenter_discovery_tag" {
  description = "EC2NodeClass의 subnetSelectorTerms·securityGroupSelectorTerms가 쓰는 karpenter.sh/discovery 태그 값"
  value       = local.name_prefix
}
