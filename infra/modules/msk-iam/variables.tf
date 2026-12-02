variable "account_id" {
  type = string
}

variable "region" {
  type    = string
  default = "ap-northeast-2"
}

# 세션 이름 `<워크로드>-<환경>`에 쓰는 환경 이름(staging·prod 등).
variable "environment" {
  type    = string
  default = "prod"
}
