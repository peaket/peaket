# F-02-7-t3 CloudTrail 자리(선택). 로그 버킷 이름이 있을 때만 KMS Sign 데이터 사건을 남기는 다중 리전 추적을 만든다.
# 로그 버킷과 그 버킷 정책은 T4 소유자 몫이다(계획 §3.2, 감독에게 3). 정본: docs/infra.md §9 '비상 런북 통제'.

resource "aws_cloudtrail" "runbook" {
  count = var.cloudtrail_s3_bucket_name == "" ? 0 : 1

  name                          = "${var.name_prefix}-runbook"
  s3_bucket_name                = var.cloudtrail_s3_bucket_name
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_logging                = true

  # KMS Sign 데이터 사건만 고른다(서울·도쿄 복제 키 모두 같은 이름의 사건이다). 관리 사건은 기본으로 남는다
  advanced_event_selector {
    name = "RunbookOperatorSigns"

    field_selector {
      field  = "eventCategory"
      equals = ["Data"]
    }

    field_selector {
      field  = "resources.type"
      equals = ["AWS::KMS::Key"]
    }

    field_selector {
      field  = "eventName"
      equals = ["Sign"]
    }
  }

  tags = var.tags
}
