variable "environment" {
  type    = string
  default = "prod"
}

# 엣지 저장소(CloudFront KeyValueStore) 하나의 ARN. 저장소는 엣지 함수를 배포하는 쪽이 만든다(T4).
variable "key_value_store_arn" {
  type = string

  validation {
    condition     = can(regex("^arn:aws:cloudfront::[0-9]{12}:key-value-store/[A-Za-z0-9-]+$", var.key_value_store_arn))
    error_message = "엣지 저장소 하나의 ARN이어야 한다(별표는 받지 않는다)."
  }
}

# 대기열 공개 파일 버킷의 ARN.
variable "queue_files_bucket_arn" {
  type = string

  validation {
    condition     = can(regex("^arn:aws:s3:::[a-z0-9.-]+$", var.queue_files_bucket_arn))
    error_message = "버킷 하나의 ARN이어야 한다(객체 경로와 별표는 받지 않는다)."
  }
}

# 함수 묶음(zip)을 올린 S3 버킷·키·객체 판. 버킷을 비우면 함수·별칭과 부르는 정책을 만들지 않는다.
variable "function_bucket" {
  type    = string
  default = ""

  # 버킷만 두고 키를 빠뜨린 적용이 함수·별칭을 지우지 않게 한 짝으로만 받는다(HOT-012 IR-04).
  validation {
    condition     = (var.function_bucket == "") == (var.function_key == "")
    error_message = "함수 묶음 버킷과 키는 함께 주거나 함께 비워야 한다."
  }
}

variable "function_key" {
  type    = string
  default = ""
}

variable "function_version" {
  type    = string
  default = ""
}

# 함수 로그의 보존 일수 [가정].
variable "log_retention_days" {
  type    = number
  default = 30
}
