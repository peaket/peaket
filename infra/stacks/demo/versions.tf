# 데모 D Terraform 판 고정(docs/devops.md §9.1, ADR-0165, 계획 docs/review/plans/INF-050-demo-2026-12-16.md).
# 제공자 잠금 파일 `.terraform.lock.hcl`을 함께 커밋한다.
terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "registry.terraform.io/hashicorp/aws"
      version = "6.74.0"
    }
  }
}
