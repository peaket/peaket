locals {
  # 측정 자원 수명(docs/devops.md §11, docs/infra.md §11). 적용 시각 + var.ttl_hours(기본 6시간)다.
  # plan마다 값이 바뀌어 태그 diff가 생기는 것은 받아들인다(계획 §9): 창이 짧고 정리 목적이 우선이다.
  ttl_expires_at = timeadd(timestamp(), "${var.ttl_hours}h")

  # 모든 자원에 붙는 태그(docs/devops.md §9.1). `peaket-portfolio`는 정리 스크립트가 남은 자원을 세는 표지다.
  common_tags = {
    Project            = "peaket"
    Environment        = "staging"
    ManagedBy          = "terraform"
    Owner              = "portfolio"
    "peaket-portfolio" = "true"
    ttl                = local.ttl_expires_at
  }

  # 스테이징 자원 이름의 앞부분. AWS 이름 길이 제한(32자)에 맞춰 짧게 둔다.
  name_prefix = "peaket-staging"

  # MSK 클러스터 이름. msk.tf와 msk-iam 모듈의 정책이 함께 쓴다(tools/ci/kafka-acl.mjs가 견준다)
  msk_cluster_names = {
    trade-control = "${local.name_prefix}-trading"
    telemetry     = "${local.name_prefix}-telemetry"
    observability = "${local.name_prefix}-observability"
  }
}
