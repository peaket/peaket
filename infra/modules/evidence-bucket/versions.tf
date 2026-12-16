# F-01-1 · INF-020 ⑩ 진단 증거 버킷 모듈의 판 범위.
# 정본: docs/infra.md 563행 '진단 증거 통제', docs/observability.md §9 681행, ADR-0070 결정 1.
# 제공자 판은 이 모듈을 부르는 스택의 잠금 파일이 정한다. provider 블록은 두지 않는다.
terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}
