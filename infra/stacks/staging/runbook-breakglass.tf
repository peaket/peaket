# F-02-7-t3 비상 런북 운영자 키·Job IAM·S3 Object Lock 앵커 버킷(T3 정적 몫).
# 모듈 infra/modules/runbook-breakglass를 스위치로만 부른다. KMS 키가 월 비용을 내고 실제 apply가 T4라 기본은 꺼짐이다.
# 켜기·되돌리기 차례는 infra/modules/runbook-breakglass/README.md와 docs/runbooks/RB-08.md다.

module "runbook_breakglass" {
  source = "../../modules/runbook-breakglass"
  count  = var.enable_runbook_breakglass ? 1 : 0

  providers = {
    aws.tokyo = aws.tokyo
  }

  name_prefix                     = local.name_prefix
  operator_ids                    = var.runbook_operator_ids
  operator_role_names             = var.runbook_operator_role_names
  key_admin_role_names            = var.runbook_key_admin_role_names
  cluster_name                    = var.cluster_name
  create_pod_identity_association = var.enable_runbook_breakglass_pod_identity
  cloudtrail_s3_bucket_name       = var.runbook_cloudtrail_s3_bucket_name
  tags                            = local.common_tags
}
