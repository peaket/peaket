# 상태는 S3에 두고 환경마다 키를 나눈다(docs/devops.md §9.1, docs/infra.md §3).
# 버킷 이름·계정은 저장소에 적지 않고 `terraform init -backend-config=...`로 받는다.
# 잠금은 DynamoDB 표가 아니라 S3 잠금 파일(`use_lockfile`, Terraform 1.11 정식)을 쓴다.
terraform {
  backend "s3" {
    key          = "staging/terraform.tfstate"
    region       = "ap-northeast-2"
    encrypt      = true
    use_lockfile = true
  }
}
