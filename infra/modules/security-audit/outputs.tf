output "role_arn" {
  description = "스캔 작업이 Pod Identity로 맡는 IAM 역할 ARN"
  value       = aws_iam_role.security_audit.arn
}

output "service_account" {
  description = "스캔 CronJob의 서비스 계정 이름(deploy/jobs/security-log-scan.yaml과 같다)"
  value       = var.service_account
}

output "cloudtrail_regions" {
  description = "LookupEvents를 읽는 지역 목록(작업 환경 값 PEAKET_CLOUDTRAIL_REGIONS의 원천)"
  value       = var.cloudtrail_regions
}
