output "key_arns" {
  description = "키 이름 → KMS 키 ARN. 스택이 워크로드 IAM 정책·Secrets Manager·CloudFront 설정에 쓴다."
  value       = local.key_arns
}

output "key_aliases" {
  description = "키 이름 → 별칭. 앱 환경 값은 별칭 대신 키 ARN을 쓴다(별칭을 바꿔 권한을 우회하지 못하게 한다)."
  value       = { for key in local.keys.keys : key.name => key.alias }
}

output "workload_kms_policy_arns" {
  description = "워크로드 → 이 모듈이 만든 IAM 정책 ARN. 역할에 붙이는 일은 스택(F-09-1)이 한다."
  value       = { for workload, policy in aws_iam_policy.workload_kms : workload => policy.arn }
}
