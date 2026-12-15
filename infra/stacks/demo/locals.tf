locals {
  # 데모 자원 수명(docs/devops.md §11, ADR-0410 결정 5). 적용 시각 + var.ttl_hours(기본 6시간)다.
  ttl_expires_at = timeadd(timestamp(), "${var.ttl_hours}h")

  # 모든 자원에 붙는 태그(docs/devops.md §9.1). `peaket-portfolio`는 정리 작업이 남은 자원을 세는 표지다.
  common_tags = {
    Project            = "peaket"
    Environment        = "demo"
    ManagedBy          = "terraform"
    Owner              = "portfolio"
    "peaket-portfolio" = "true"
    ttl                = local.ttl_expires_at
  }

  # 데모 자원 이름의 앞부분. AWS 이름 길이 제한에 맞춰 짧게 둔다.
  name_prefix = "peaket-demo"
}
