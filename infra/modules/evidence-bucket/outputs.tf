# F-01-1 · INF-020 ⑩ 진단 증거 버킷 모듈 출력. T4의 수집기·서비스 환경 값과 감사 대조가 읽는다.

output "bucket_name" {
  description = "진단 증거 S3 버킷 이름(deploy/envs/<환경>의 diagnose.bucket 값)"
  value       = aws_s3_bucket.evidence.bucket
}

output "bucket_arn" {
  description = "진단 증거 S3 버킷 ARN"
  value       = aws_s3_bucket.evidence.arn
}

output "kms_key_arn" {
  description = "진단 증거 버킷의 전용 SSE-KMS 키 ARN"
  value       = aws_kms_key.evidence.arn
}

output "kms_key_alias" {
  description = "진단 증거 버킷의 전용 KMS 키 별칭(alias/<name_prefix>-evidence)"
  value       = aws_kms_alias.evidence.name
}

output "writer_role_arn" {
  description = "증거 수집기가 Pod Identity로 맡는 서비스 역할 ARN(암호화·자기 접두사 쓰기만)"
  value       = aws_iam_role.evidence_collector.arn
}

output "writer_role_name" {
  description = "증거 수집기 서비스 역할 이름"
  value       = aws_iam_role.evidence_collector.name
}

output "pod_identity_association_arn" {
  description = "증거 수집기 서비스 계정의 Pod Identity 연결 ARN(var.enable_pod_identity=false면 null)"
  value       = one(aws_eks_pod_identity_association.evidence_collector[*].arn)
}
