# F-02-7-t3 비상 런북 운영자 서명 키·Job IAM·S3 Object Lock 앵커 버킷 모듈의 판 범위.
# 정본: docs/security/secrets-and-keys.md '비상 런북 운영자 서명 키', docs/infra.md §9 '비상 런북 통제',
# docs/runbooks/RB-08.md, ADR-0053 결정 11·ADR-0366 결정 8·ADR-0443·ADR-0449.
# 복제 키가 도쿄(ap-northeast-1)에 서므로 aws 제공자 별칭 aws.tokyo를 요구한다. provider 블록은 두지 않는다(스택이 준다).
terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.tokyo]
    }
  }
}
