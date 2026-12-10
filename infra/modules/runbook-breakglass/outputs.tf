# F-02-7-t3 비상 런북 모듈 출력. T4의 Job 차트 값·감사 대조와 EKS 접근 항목이 읽는다.

output "audit_bucket_name" {
  description = "S3 Object Lock 앵커 버킷 이름(차트 auditBucket 값)"
  value       = aws_s3_bucket.audit.bucket
}

output "audit_bucket_arn" {
  description = "S3 Object Lock 앵커 버킷 ARN"
  value       = aws_s3_bucket.audit.arn
}

output "audit_key_arn" {
  description = "앵커 버킷 SSE-KMS에 쓰는 고객 관리 감사 키 ARN(T4 암호화 대조)"
  value       = aws_kms_key.audit.arn
}

output "operator_key_arns" {
  description = "운영자 키 ID → 서울 KMS 키 ARN. 키 정책·감사 대조의 원천이다"
  value       = { for id, key in aws_kms_key.operator : id => key.arn }
}

output "operator_key_aliases" {
  description = "운영자 키 ID → KMS 별칭(alias/peaket-runbook-operator-<id>)"
  value       = { for id, alias in aws_kms_alias.operator : id => alias.name }
}

output "tokyo_replica_arns" {
  description = "운영자 키 ID → 도쿄 복제 키 ARN(RB-08 §6 서울 KMS 장애 때 서명)"
  value       = { for id, key in aws_kms_replica_key.operator : id => key.arn }
}

output "job_role_arn" {
  description = "비상 런북 Job이 Pod Identity로 맡는 IAM 역할 ARN"
  value       = aws_iam_role.job.arn
}

output "pod_identity_association_arn" {
  description = "Job 서비스 계정의 Pod Identity 연결 ARN(var.create_pod_identity_association=false면 null)"
  value       = one(aws_eks_pod_identity_association.job[*].arn)
}

output "cloudtrail_name" {
  description = "KMS Sign 데이터 사건을 남기는 다중 리전 추적 이름(var.cloudtrail_s3_bucket_name이 비면 null)"
  value       = one(aws_cloudtrail.runbook[*].name)
}
