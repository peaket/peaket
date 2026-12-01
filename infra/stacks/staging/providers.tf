# 서울 리전이 기본이다(ADR-0031). CloudFront 시청자 인증서만 us-east-1에서 만든다(docs/infra.md §4, ADR-0144 결정 9).
provider "aws" {
  region = var.region

  default_tags {
    tags = local.common_tags
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = local.common_tags
  }
}

# cert-manager 차트 릴리스에만 쓴다(var.enable_cert_manager 기본 false). 클러스터가 생기기 전에는
# ambient kubeconfig가 없어도 이 스택은 계획·검증까지만 돈다(계획 §9).
provider "helm" {}
