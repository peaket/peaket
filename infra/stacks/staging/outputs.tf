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

output "observability_storage_buckets" {
  description = "Loki·Tempo 저장 버킷 이름(var.enable_observability_storage=false면 빈 map)"
  value = {
    for name, bucket in aws_s3_bucket.observability : name => bucket.bucket
  }
}

output "access_log_copy_bucket_name" {
  description = "법정 접속기록 하루 사본 버킷 이름(var.enable_observability_storage=false면 null)"
  value       = one(aws_s3_bucket.access_log_copy[*].bucket)
}

output "access_log_export_role_arn" {
  description = "하루 사본 쓰기 역할 ARN(var.enable_observability_storage=false면 null)"
  value       = one(aws_iam_role.access_log_export[*].arn)
}

output "access_log_restore_role_arn" {
  description = "하루 사본 복원 역할 ARN(var.enable_observability_storage=false면 null)"
  value       = one(aws_iam_role.access_log_restore[*].arn)
}

output "observability_kms_key_arn" {
  description = "관측 저장소·하루 사본 버킷의 KMS 키 ARN(var.enable_observability_storage=false면 null)"
  value       = one(aws_kms_key.observability[*].arn)
}

output "notify_ses_topic_arn" {
  description = "알림 SES 결과 SNS 토픽 ARN(var.enable_notify=false면 null)"
  value       = one(module.notify_ses[*].sns_topic_arn)
}

output "notify_sender_role_arn" {
  description = "core-notify-sender가 Pod Identity로 맡는 발송 역할 ARN(var.enable_notify=false면 null)"
  value       = one(module.notify_ses[*].sender_role_arn)
}

output "notify_env" {
  description = "core-notify-sender 환경 값 파일에 옮길 PEAKET_NOTIFY_*·PEAKET_SES_* 여섯(var.enable_notify=false면 빈 map)"
  value       = try(module.notify_ses[0].notify_env, {})
}

output "security_audit_role_arn" {
  description = "보안 감사 스캔이 Pod Identity로 맡는 IAM 역할 ARN(var.enable_security_audit=false면 null)"
  value       = one(module.security_audit[*].role_arn)
}

output "security_audit_service_account" {
  description = "보안 감사 스캔 CronJob의 서비스 계정 이름(var.enable_security_audit=false면 null)"
  value       = one(module.security_audit[*].service_account)
}

output "security_audit_cloudtrail_regions" {
  description = "CloudTrail LookupEvents를 읽는 지역 목록(var.enable_security_audit=false면 null)"
  value       = one(module.security_audit[*].cloudtrail_regions)
}

output "runbook_audit_bucket_name" {
  description = "비상 런북 S3 Object Lock 앵커 버킷 이름(var.enable_runbook_breakglass=false면 null)"
  value       = try(module.runbook_breakglass[0].audit_bucket_name, null)
}

output "runbook_job_role_arn" {
  description = "비상 런북 Job이 Pod Identity로 맡는 IAM 역할 ARN(var.enable_runbook_breakglass=false면 null)"
  value       = try(module.runbook_breakglass[0].job_role_arn, null)
}

output "runbook_operator_key_aliases" {
  description = "비상 런북 운영자 키 ID → KMS 별칭(var.enable_runbook_breakglass=false면 null)"
  value       = try(module.runbook_breakglass[0].operator_key_aliases, null)
}

output "evidence_bucket_name" {
  description = "진단 증거 S3 버킷 이름(var.enable_evidence_bucket=false면 null). 환경 값 diagnose.bucket에 옮긴다"
  value       = try(module.evidence_bucket[0].bucket_name, null)
}

output "evidence_kms_key_arn" {
  description = "진단 증거 버킷의 전용 KMS 키 ARN(var.enable_evidence_bucket=false면 null)"
  value       = try(module.evidence_bucket[0].kms_key_arn, null)
}

output "evidence_writer_role_arn" {
  description = "증거 수집기 서비스 역할 ARN(var.enable_evidence_bucket=false면 null)"
  value       = try(module.evidence_bucket[0].writer_role_arn, null)
}
