output "ttl_expires_at" {
  description = "TTL이 끝나는 시각(RFC 3339). 정리 작업은 이 값이 지나면 자원을 지운다"
  value       = local.ttl_expires_at
}

output "public_ip" {
  description = "데모 호스트 이름이 가리킬 탄력적 IPv4 주소"
  value       = aws_eip.demo.public_ip
}

output "demo_url" {
  description = "데모 입구 기본 주소(도메인은 소유자 terraform.tfvars 값)"
  value       = "https://${var.demo_domain}"
}

output "instance_id" {
  description = "단일 노드 k3s EC2 인스턴스 ID(SSM 세션 대상)"
  value       = aws_instance.k3s.id
}

output "budget_name" {
  description = "AWS Budgets 예산 이름"
  value       = aws_budgets_budget.demo.name
}
