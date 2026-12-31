output "waf_ipset_v4" {
  description = "PEAKET_WAF_IPSET_V4의 값('<이름>|<ID>'). ops-svc와 waf-block-expirer가 같은 값을 받는다"
  value       = "${aws_wafv2_ip_set.ops_block["v4"].name}|${aws_wafv2_ip_set.ops_block["v4"].id}"
}

output "waf_ipset_v6" {
  description = "PEAKET_WAF_IPSET_V6의 값('<이름>|<ID>')"
  value       = "${aws_wafv2_ip_set.ops_block["v6"].name}|${aws_wafv2_ip_set.ops_block["v6"].id}"
}

output "ops_svc_policy" {
  description = "ops-svc 역할에 붙일 정책 문서(JSON). 관제용 IP 집합 둘과 대기열 파일 배포 하나만 연다"
  value       = data.aws_iam_policy_document.ops_svc.json
}

output "expirer_role_arn" {
  description = "만료 차단 정리 작업이 Pod Identity로 맡는 IAM 역할 ARN"
  value       = aws_iam_role.expirer.arn
}
