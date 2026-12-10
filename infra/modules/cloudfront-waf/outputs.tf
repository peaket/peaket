output "distribution_ids" {
  description = "배포 이름 → CloudFront 배포 ID. 무효화(CreateInvalidation)가 쓴다."
  value = {
    www         = aws_cloudfront_distribution.www.id
    queue       = aws_cloudfront_distribution.queue.id
    queue-files = aws_cloudfront_distribution.queue_files.id
    api         = aws_cloudfront_distribution.api.id
    partner     = aws_cloudfront_distribution.partner.id
    console     = aws_cloudfront_distribution.console.id
    scanner     = aws_cloudfront_distribution.scanner.id
    developers  = aws_cloudfront_distribution.developers.id
  }
}

output "distribution_domains" {
  description = "배포 이름 → CloudFront 기본 도메인. DNS(별칭) 연결은 스택이 한다."
  value = {
    www         = aws_cloudfront_distribution.www.domain_name
    queue       = aws_cloudfront_distribution.queue.domain_name
    queue-files = aws_cloudfront_distribution.queue_files.domain_name
    api         = aws_cloudfront_distribution.api.domain_name
    partner     = aws_cloudfront_distribution.partner.domain_name
    console     = aws_cloudfront_distribution.console.domain_name
    scanner     = aws_cloudfront_distribution.scanner.domain_name
    developers  = aws_cloudfront_distribution.developers.domain_name
  }
}

output "web_acl_arns" {
  description = "웹 ACL 이름 → ARN. queue-files·developers 배포에는 웹 ACL을 붙이지 않는다(D-T37 ①)."
  value = {
    queue-api              = aws_wafv2_web_acl.queue_api.arn
    screen-partner-console = aws_wafv2_web_acl.screen_partner_console.arn
    api                    = aws_wafv2_web_acl.api.arn
  }
}

output "console_allowlist_ip_set_arn" {
  description = "관제 허용 IP 목록 IP set ARN. 실제 사무실 대역으로 바꾸는 일은 소유자·플랫폼 담당 몫이다."
  value       = aws_wafv2_ip_set.console_allowlist.arn
}

output "cache_policy_ids" {
  description = "캐시 정책 이름 → ID. SR-T11 ②(쿠키를 캐시 키에서 뺌) 검사가 이름으로 찾는다."
  value       = local.cache_policy_ids
}

output "origin_request_policy_ids" {
  description = "원본 요청 정책 이름 → ID. ASN·JA4 헤더가 여기 들어 있다."
  value       = local.origin_request_ids
}
