# F-09-6-t1 보안 감사 스캔 역할·Pod Identity 자리. 정본: docs/review/plans/F-09-6-t1.md §5.4, ADR-0441 결정 7.
# 기본은 꺼 둔다(true로 바꾸면 IAM 역할·정책이 생기고, enable_security_audit_pod_identity까지 켜야 Pod Identity가 붙는다).
module "security_audit" {
  source = "../../modules/security-audit"
  count  = var.enable_security_audit ? 1 : 0

  name_prefix          = local.name_prefix
  waf_log_bucket_arns  = var.security_audit_waf_log_bucket_arns
  waf_log_kms_key_arns = var.security_audit_waf_log_kms_key_arns
  cloudtrail_regions   = var.security_audit_cloudtrail_regions
  enable_pod_identity  = var.enable_security_audit_pod_identity
  cluster_name         = var.cluster_name
  tags                 = local.common_tags
}
