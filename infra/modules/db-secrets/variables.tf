variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  type    = string
  default = "ap-northeast-2"
}

# 비밀을 봉인하는 고객 관리 키(CMK) ARN. 비우면 AWS 관리형 키를 쓴다. 운영은 정본이 정한 CMK를 넘긴다(T4).
variable "kms_key_arn" {
  type    = string
  default = ""
}

# 교체 Lambda zip을 올린 S3 버킷·키·객체 판. 비우면 함수·일정을 만들지 않는다(zip은 소유자·CI가 올린다).
variable "rotation_lambda_bucket" {
  type    = string
  default = ""
}

variable "rotation_lambda_key" {
  type    = string
  default = ""
}

variable "rotation_lambda_version" {
  type    = string
  default = ""
}
