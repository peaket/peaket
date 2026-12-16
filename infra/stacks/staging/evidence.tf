# F-01-1 · INF-020 ⑩ 진단 증거 버킷(T3 정적 설계). 실제 apply는 T4(소유자 몫)다.
# 모듈 infra/modules/evidence-bucket을 스위치로만 부른다. 전용 KMS 키 월 비용·실제 apply 때문에 기본은 꺼짐이다.
# 정본: docs/infra.md 563행 '진단 증거 통제', docs/observability.md §9 681행, ADR-0070 결정 1.
# 진단 증거 버킷은 14일·30일 태그 수명 주기를 쓰므로 Object Lock을 켜지 않는다(조사 증거 버킷·감사 버킷과 다르다).
# 켜기·긴급 접근 역할·CloudTrail 데이터 이벤트·Pod Identity 차례는 infra/modules/evidence-bucket/README.md다.

module "evidence_bucket" {
  source = "../../modules/evidence-bucket"
  count  = var.enable_evidence_bucket ? 1 : 0

  name_prefix                = local.name_prefix
  emergency_access_role_arns = var.evidence_emergency_access_role_arns
  enable_pod_identity        = var.enable_evidence_pod_identity
  cluster_name               = var.cluster_name
  tags                       = local.common_tags
}
