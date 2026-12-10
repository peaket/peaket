variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  type    = string
  default = "ap-northeast-2"
}

# 키 정책을 바꾸고 키를 끄거나 삭제를 예약하는 플랫폼(SRE) 역할 이름. 계정 루트 주체는 쓰지 않는다(정본).
# 실제 역할 이름은 F-09-1/INF-020이 정한다([가정]).
variable "key_admin_role_names" {
  type    = list(string)
  default = ["peaket-platform-admin"]
}
