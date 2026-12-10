# 판 고정(docs/devops.md §9.1, ADR-0165). 제공자 잠금 파일 `.terraform.lock.hcl`을 함께 커밋한다.
# 하한 1.11은 S3 잠금 파일(`use_lockfile`)이 정식이 된 판이다(docs/devops.md §9.1). 그 아래는 받지 않는다.
terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "registry.terraform.io/hashicorp/aws"
      version = "6.74.0"
    }
    helm = {
      source  = "registry.terraform.io/hashicorp/helm"
      version = "3.3.0"
    }
  }
}
