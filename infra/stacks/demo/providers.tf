# 서울 리전이 기본이다(ADR-0031). 모든 자원에 TTL·정리 표지 태그를 기본으로 붙인다(docs/devops.md §11).
provider "aws" {
  region = var.region

  default_tags {
    tags = local.common_tags
  }
}
