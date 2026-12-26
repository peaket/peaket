# F-09-4 CloudFront·WAF·응답 헤더(T3). 정본: docs/infra.md §4.1·§9 WAF 규칙표, docs/infra.md:333~352·:538~578.
# 값의 원천은 같은 폴더의 edge-plan.json이다. 배포 여덟·캐시 정책·응답 헤더 정책·웹 ACL 이름이 1:1이다.
# 시청자 최소 TLS(minimum_protocol_version)는 값의 원천이 edge-plan.json이지만, Trivy가 jsondecode를 풀지 못해 글자로 적는다(ADR-0417 결정 3, 같은지는 D-T37이 본다).
# 실제 배포(apply)는 AWS 계정·ACM·로그 버킷이 생긴 뒤(T4)이고, 이 파일은 terraform validate까지만 확인한다.
# WAF(CLOUDFRONT 범위)는 us-east-1에서만 만들 수 있다. 이 모듈을 부르는 스택은 us-east-1 provider 별칭을 넘긴다.
locals {
  edge         = jsondecode(file("${path.module}/edge-plan.json"))
  distribution = { for item in local.edge.distributions : item.name => item }

  cache_policy_ids = {
    screen-html   = aws_cloudfront_cache_policy.screen_html.id
    no-store      = aws_cloudfront_cache_policy.no_store.id
    static        = aws_cloudfront_cache_policy.static.id
    search-api    = aws_cloudfront_cache_policy.search_api.id
    shuffle-proof = aws_cloudfront_cache_policy.shuffle_proof.id
  }
  response_headers_ids = {
    screen          = aws_cloudfront_response_headers_policy.screen.id
    screen-app-csp  = aws_cloudfront_response_headers_policy.screen_app_csp.id
    console-app-csp = aws_cloudfront_response_headers_policy.console_app_csp.id
    scanner-app-csp = aws_cloudfront_response_headers_policy.scanner_app_csp.id
    api             = aws_cloudfront_response_headers_policy.api.id
    queue-result    = aws_cloudfront_response_headers_policy.queue_result.id
  }
  origin_request_ids = {
    www-app   = aws_cloudfront_origin_request_policy.www_app.id
    telemetry = aws_cloudfront_origin_request_policy.telemetry.id
    queue-api = aws_cloudfront_origin_request_policy.queue_api.id
    api       = aws_cloudfront_origin_request_policy.api.id
    static    = aws_cloudfront_origin_request_policy.static.id
  }
  behavior_methods = {
    read = ["GET", "HEAD", "OPTIONS"]
    all  = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
  }
  telemetry_app = {
    for name, distribution in local.distribution :
    name => try([for behavior in distribution.behaviors : behavior.xPeaketApp if behavior.path == "/_t/*"][0], null)
  }
  web_acl_ids = {
    queue-api              = aws_wafv2_web_acl.queue_api.arn
    screen-partner-console = aws_wafv2_web_acl.screen_partner_console.arn
    api                    = aws_wafv2_web_acl.api.arn
  }
}

resource "aws_cloudfront_cache_policy" "screen_html" {
  name        = "screen-html"
  min_ttl     = 0
  default_ttl = 60
  max_ttl     = 300
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

resource "aws_cloudfront_cache_policy" "no_store" {
  name        = "no-store"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 0
  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

resource "aws_cloudfront_cache_policy" "static" {
  name        = "static"
  min_ttl     = 86400
  default_ttl = 2592000
  max_ttl     = 31536000
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

resource "aws_cloudfront_cache_policy" "search_api" {
  name        = "search-api"
  min_ttl     = 0
  default_ttl = 60
  max_ttl     = 300
  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config {
      query_string_behavior = "whitelist"
      query_strings { items = ["q", "page", "limit"] }
    }
  }
}

resource "aws_cloudfront_cache_policy" "shuffle_proof" {
  name        = "shuffle-proof"
  min_ttl     = 0
  default_ttl = 5
  max_ttl     = 5
  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# 원본 요청 정책: 대기열 API·api에는 ASN·JA4를, www 로그인 경로에는 ASN을 실어 보낸다(봇 방어·감사).
resource "aws_cloudfront_origin_request_policy" "www_app" {
  name = "www-app"
  cookies_config { cookie_behavior = "all" }
  headers_config {
    header_behavior = "whitelist"
    headers { items = ["CloudFront-Viewer-ASN", "content-type"] }
  }
  query_strings_config { query_string_behavior = "all" }
}

# /_t/* 텔레메트리 입구(파트너·관제·스캐너 배포): 본문 형식을 넘기고 쿠키·쿼리 문자열은 넘기지 않는다.
resource "aws_cloudfront_origin_request_policy" "telemetry" {
  name = "telemetry"
  cookies_config { cookie_behavior = "none" }
  headers_config {
    header_behavior = "whitelist"
    headers { items = ["content-type"] }
  }
  query_strings_config { query_string_behavior = "none" }
}

resource "aws_cloudfront_origin_request_policy" "queue_api" {
  name = "queue-api"
  cookies_config { cookie_behavior = "all" }
  headers_config {
    header_behavior = "whitelist"
    headers { items = ["CloudFront-Viewer-ASN", "CloudFront-Viewer-JA4-Fingerprint"] }
  }
  query_strings_config { query_string_behavior = "all" }
}

resource "aws_cloudfront_origin_request_policy" "api" {
  name = "api"
  cookies_config { cookie_behavior = "all" }
  headers_config {
    header_behavior = "whitelist"
    headers { items = ["CloudFront-Viewer-ASN", "CloudFront-Viewer-JA4-Fingerprint"] }
  }
  query_strings_config { query_string_behavior = "all" }
}

resource "aws_cloudfront_origin_request_policy" "static" {
  name = "static"
  cookies_config { cookie_behavior = "none" }
  headers_config { header_behavior = "none" }
  query_strings_config { query_string_behavior = "none" }
}

resource "aws_cloudfront_response_headers_policy" "screen" {
  name = "screen"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    content_security_policy {
      content_security_policy = "default-src 'none'; frame-ancestors 'none'"
      override                = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
}

# 앱이 CSP를 보내는 배포는 엣지가 CSP를 덮지 않는다. 실제 앱 CSP는 packages/config/headers/security-headers.mjs가 정본이다.
resource "aws_cloudfront_response_headers_policy" "screen_app_csp" {
  name = "screen-app-csp"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
}

resource "aws_cloudfront_response_headers_policy" "console_app_csp" {
  name = "console-app-csp"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }
  }
}

resource "aws_cloudfront_response_headers_policy" "scanner_app_csp" {
  name = "scanner-app-csp"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }
  }
}

resource "aws_cloudfront_response_headers_policy" "api" {
  name = "api"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    content_security_policy {
      content_security_policy = "default-src 'none'; frame-ancestors 'none'"
      override                = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
}

# 대기열 결과 파일(~ 큐 파일 배포)은 CORS로 화면 출처를 연다. 값은 edge-plan.json의 queueFiles.resultHeaders와 같다.
resource "aws_cloudfront_response_headers_policy" "queue_result" {
  name = "queue-result"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    content_security_policy {
      content_security_policy = "default-src 'none'; frame-ancestors 'none'"
      override                = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
  cors_config {
    access_control_allow_credentials = false
    access_control_allow_origins {
      items = ["https://www.peaket.example"]
    }
    access_control_allow_headers {
      items = ["*"]
    }
    access_control_allow_methods {
      items = ["GET", "HEAD", "OPTIONS"]
    }
    access_control_max_age_sec = 600
    origin_override            = true
  }
}

# 관제 허용 IP 목록. 정본 값(203.0.113.0/24)은 [가정]이고 소유자가 실제 사무실 대역으로 바꾼다.
resource "aws_wafv2_ip_set" "console_allowlist" {
  name               = "console-allowlist"
  scope              = "CLOUDFRONT"
  ip_address_version = "IPV4"
  addresses          = ["203.0.113.0/24"]
}

# 규칙 순서(정본): 관제 허용 IP → IP 평판 → 기본 규칙 → 텔레메트리 /_t/* IP 속도 제한 → IP 속도 제한 → Bot Control.
# 규칙 순서는 정적 시험(platform-security.mjs edge)과 tools/ci/f09-4-t3.test.mjs가 함께 본다.
resource "aws_wafv2_web_acl" "queue_api" {
  name  = "queue-api"
  scope = "CLOUDFRONT"
  default_action {
    allow {}
  }
  rule {
    name     = "ip-reputation"
    priority = 1
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesAmazonIpReputationList"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "queue-api-ip-reputation"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "common"
    priority = 2
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "queue-api-common"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "rate"
    priority = 3
    action {
      count {}
    }
    statement {
      rate_based_statement {
        limit                 = 2000
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "queue-api-rate"
      sampled_requests_enabled   = true
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "queue-api"
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl" "screen_partner_console" {
  name  = "screen-partner-console"
  scope = "CLOUDFRONT"
  default_action {
    allow {}
  }
  custom_response_body {
    key          = "admin-login-rate"
    content_type = "APPLICATION_JSON"
    content      = jsonencode({ type = "about:blank", title = "Too Many Requests", status = 429 })
  }
  # 맨 앞: 관제 허용 IP 목록에 없는 요청만 콘솔·ops-api 호스트에서 막는다.
  rule {
    name     = "console-allowlist"
    priority = 1
    action {
      block {}
    }
    statement {
      and_statement {
        statement {
          not_statement {
            statement {
              ip_set_reference_statement {
                arn = aws_wafv2_ip_set.console_allowlist.arn
              }
            }
          }
        }
        statement {
          or_statement {
            statement {
              byte_match_statement {
                search_string         = "console.peaket.example"
                positional_constraint = "EXACTLY"
                field_to_match {
                  single_header { name = "host" }
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
            statement {
              byte_match_statement {
                search_string         = "ops-api.peaket.example"
                positional_constraint = "EXACTLY"
                field_to_match {
                  single_header { name = "host" }
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-allowlist"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "ip-reputation"
    priority = 2
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesAmazonIpReputationList"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-ip-reputation"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "common"
    priority = 3
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-common"
      sampled_requests_enabled   = true
    }
  }
  # /_t/* 텔레메트리 속도 제한: 네 화면 호스트의 /_t/ 경로만 IP당 300초·60회 [가정]로 센다(처음 count).
  # 한도·block 전환은 출시 뒤 실제 트래픽과 오탐을 본 뒤 소유자·감독이 정한다.
  rule {
    name     = "telemetry-rate"
    priority = 4
    action {
      count {}
    }
    statement {
      rate_based_statement {
        limit                 = 60
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
        scope_down_statement {
          and_statement {
            statement {
              or_statement {
                statement {
                  byte_match_statement {
                    search_string         = "www.peaket.example"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      single_header { name = "host" }
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }
                statement {
                  byte_match_statement {
                    search_string         = "partner.peaket.example"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      single_header { name = "host" }
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }
                statement {
                  byte_match_statement {
                    search_string         = "console.peaket.example"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      single_header { name = "host" }
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }
                statement {
                  byte_match_statement {
                    search_string         = "scanner.peaket.example"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      single_header { name = "host" }
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }
              }
            }
            statement {
              byte_match_statement {
                search_string         = "/_t/"
                positional_constraint = "STARTS_WITH"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-telemetry-rate"
      sampled_requests_enabled   = true
    }
  }
  # 관리 계정 로그인: 두 경로의 POST를 IP당 300초·50회 [가정]에서 막는다(docs/security/auth-controls.md §2.1 C1·§5, AC-T8).
  # 다른 속도 규칙과 달리 처음부터 막는다. 관제·파트너 로그인만 보므로 관객의 공유 IP와 겹치지 않는다.
  rule {
    name     = "admin-login-rate"
    priority = 5
    action {
      block {
        custom_response {
          response_code            = 429
          custom_response_body_key = "admin-login-rate"
          response_header {
            name  = "Retry-After"
            value = "300"
          }
        }
      }
    }
    statement {
      rate_based_statement {
        limit                 = 50
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
        scope_down_statement {
          and_statement {
            statement {
              byte_match_statement {
                search_string         = "POST"
                positional_constraint = "EXACTLY"
                field_to_match {
                  method {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
            statement {
              or_statement {
                statement {
                  byte_match_statement {
                    search_string         = "/v1/partner/auth/sessions"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
                statement {
                  byte_match_statement {
                    search_string         = "/v1/ops/auth/sessions"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-admin-login-rate"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "rate"
    priority = 6
    action {
      count {}
    }
    statement {
      rate_based_statement {
        limit                 = 2000
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-rate"
      sampled_requests_enabled   = true
    }
  }
  # Bot Control은 화면 ACL 하나에만, 소비자 로그인 시작·소셜 콜백 경로로 범위를 좁혀 세기 모드로 건다.
  rule {
    name     = "bot-control"
    priority = 7
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesBotControlRuleSet"
        vendor_name = "AWS"
        managed_rule_group_configs {
          aws_managed_rules_bot_control_rule_set {
            inspection_level = "COMMON"
          }
        }
        scope_down_statement {
          and_statement {
            statement {
              byte_match_statement {
                search_string         = "www.peaket.example"
                positional_constraint = "EXACTLY"
                field_to_match {
                  single_header { name = "host" }
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
            statement {
              byte_match_statement {
                search_string         = "/login/"
                positional_constraint = "STARTS_WITH"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "screen-partner-console-bot-control"
      sampled_requests_enabled   = true
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "screen-partner-console"
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl" "api" {
  name  = "api"
  scope = "CLOUDFRONT"
  default_action {
    allow {}
  }
  rule {
    name     = "ip-reputation"
    priority = 1
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesAmazonIpReputationList"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "api-ip-reputation"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "common"
    priority = 2
    action {
      count {}
    }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "api-common"
      sampled_requests_enabled   = true
    }
  }
  rule {
    name     = "rate"
    priority = 3
    action {
      count {}
    }
    statement {
      rate_based_statement {
        limit                 = 2000
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "api-rate"
      sampled_requests_enabled   = true
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "api"
    sampled_requests_enabled   = true
  }
}

# 로그: 허용 판정은 버리고(BLOCK·COUNT만 남긴다) 쿼리 문자열은 가린다(D-T37 ④). 버킷 ARN은 스택이 준다.
resource "aws_wafv2_web_acl_logging_configuration" "queue_api" {
  count                   = var.waf_log_bucket_arn == "" ? 0 : 1
  resource_arn            = aws_wafv2_web_acl.queue_api.arn
  log_destination_configs = [var.waf_log_bucket_arn]
  redacted_fields {
    query_string {}
  }
  logging_filter {
    default_behavior = "DROP"
    filter {
      behavior    = "KEEP"
      requirement = "MEETS_ANY"
      condition {
        action_condition { action = "BLOCK" }
      }
      condition {
        action_condition { action = "COUNT" }
      }
    }
  }
}

resource "aws_wafv2_web_acl_logging_configuration" "screen_partner_console" {
  count                   = var.waf_log_bucket_arn == "" ? 0 : 1
  resource_arn            = aws_wafv2_web_acl.screen_partner_console.arn
  log_destination_configs = [var.waf_log_bucket_arn]
  redacted_fields {
    query_string {}
  }
  logging_filter {
    default_behavior = "DROP"
    filter {
      behavior    = "KEEP"
      requirement = "MEETS_ANY"
      condition {
        action_condition { action = "BLOCK" }
      }
      condition {
        action_condition { action = "COUNT" }
      }
    }
  }
}

resource "aws_wafv2_web_acl_logging_configuration" "api" {
  count                   = var.waf_log_bucket_arn == "" ? 0 : 1
  resource_arn            = aws_wafv2_web_acl.api.arn
  log_destination_configs = [var.waf_log_bucket_arn]
  redacted_fields {
    query_string {}
  }
  logging_filter {
    default_behavior = "DROP"
    filter {
      behavior    = "KEEP"
      requirement = "MEETS_ANY"
      condition {
        action_condition { action = "BLOCK" }
      }
      condition {
        action_condition { action = "COUNT" }
      }
    }
  }
}

resource "aws_cloudfront_distribution" "www" {
  comment = "PEAKET www (F-09-4)"
  enabled = true
  aliases = local.distribution["www"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "www-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
    custom_header {
      name  = "x-peaket-origin-verify"
      value = var.origin_verify_value
    }
    custom_header {
      name  = "X-Peaket-App"
      value = local.telemetry_app["www"]
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["www"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    compress                   = local.distribution["www"].defaultBehavior.cachePolicy != "no-store"
    target_origin_id           = "www-origin"
    viewer_protocol_policy     = local.distribution["www"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["www"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["www"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["www"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["www"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      compress                   = ordered_cache_behavior.value.cachePolicy != "no-store"
      target_origin_id           = try(ordered_cache_behavior.value.origin, "www-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  web_acl_id = local.web_acl_ids[local.distribution["www"].webAcl]
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/www/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-www"
    "peaket.io/distribution" = "www"
  }
}

resource "aws_cloudfront_distribution" "queue" {
  comment = "PEAKET queue (F-09-4)"
  enabled = true
  aliases = local.distribution["queue"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "queue-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["queue"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "queue-origin"
    viewer_protocol_policy     = local.distribution["queue"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["queue"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["queue"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["queue"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["queue"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      target_origin_id           = try(ordered_cache_behavior.value.origin, "queue-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  web_acl_id = local.web_acl_ids[local.distribution["queue"].webAcl]
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/queue/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-queue"
    "peaket.io/distribution" = "queue"
  }
}

resource "aws_cloudfront_distribution" "queue_files" {
  comment = "PEAKET queue-files (F-09-4)"
  enabled = true
  aliases = local.distribution["queue-files"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "queue-files-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["queue-files"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "queue-files-origin"
    viewer_protocol_policy     = local.distribution["queue-files"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["queue-files"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["queue-files"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["queue-files"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["queue-files"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      target_origin_id           = try(ordered_cache_behavior.value.origin, "queue-files-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/queue-files/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-queue-files"
    "peaket.io/distribution" = "queue-files"
  }
}

resource "aws_cloudfront_distribution" "api" {
  comment = "PEAKET api (F-09-4)"
  enabled = true
  aliases = local.distribution["api"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "api-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["api"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "api-origin"
    viewer_protocol_policy     = local.distribution["api"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["api"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["api"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["api"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["api"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      target_origin_id           = try(ordered_cache_behavior.value.origin, "api-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  web_acl_id = local.web_acl_ids[local.distribution["api"].webAcl]
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/api/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-api"
    "peaket.io/distribution" = "api"
  }
}

resource "aws_cloudfront_distribution" "partner" {
  comment = "PEAKET partner (F-09-4)"
  enabled = true
  aliases = local.distribution["partner"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "partner-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
    custom_header {
      name  = "x-peaket-origin-verify"
      value = var.origin_verify_value
    }
    custom_header {
      name  = "X-Peaket-App"
      value = local.telemetry_app["partner"]
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["partner"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    compress                   = local.distribution["partner"].defaultBehavior.cachePolicy != "no-store"
    target_origin_id           = "partner-origin"
    viewer_protocol_policy     = local.distribution["partner"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["partner"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["partner"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["partner"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["partner"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      compress                   = ordered_cache_behavior.value.cachePolicy != "no-store"
      target_origin_id           = try(ordered_cache_behavior.value.origin, "partner-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  web_acl_id = local.web_acl_ids[local.distribution["partner"].webAcl]
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/partner/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-partner"
    "peaket.io/distribution" = "partner"
  }
}

resource "aws_cloudfront_distribution" "console" {
  comment = "PEAKET console (F-09-4)"
  enabled = true
  aliases = local.distribution["console"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "console-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
  }
  origin {
    domain_name = var.telemetry_origin_domain_name
    origin_id   = "telemetry-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
    custom_header {
      name  = "x-peaket-origin-verify"
      value = var.origin_verify_value
    }
    custom_header {
      name  = "X-Peaket-App"
      value = local.telemetry_app["console"]
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["console"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    compress                   = local.distribution["console"].defaultBehavior.cachePolicy != "no-store"
    target_origin_id           = "console-origin"
    viewer_protocol_policy     = local.distribution["console"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["console"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["console"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["console"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["console"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      compress                   = ordered_cache_behavior.value.cachePolicy != "no-store"
      target_origin_id           = try(ordered_cache_behavior.value.origin, "console-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  web_acl_id = local.web_acl_ids[local.distribution["console"].webAcl]
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/console/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-console"
    "peaket.io/distribution" = "console"
  }
}

resource "aws_cloudfront_distribution" "scanner" {
  comment = "PEAKET scanner (F-09-4)"
  enabled = true
  aliases = local.distribution["scanner"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "scanner-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
  }
  origin {
    domain_name = var.telemetry_origin_domain_name
    origin_id   = "telemetry-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
    custom_header {
      name  = "x-peaket-origin-verify"
      value = var.origin_verify_value
    }
    custom_header {
      name  = "X-Peaket-App"
      value = local.telemetry_app["scanner"]
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["scanner"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    compress                   = local.distribution["scanner"].defaultBehavior.cachePolicy != "no-store"
    target_origin_id           = "scanner-origin"
    viewer_protocol_policy     = local.distribution["scanner"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["scanner"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["scanner"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["scanner"].defaultBehavior.originRequestPolicy]
  }
  dynamic "ordered_cache_behavior" {
    for_each = local.distribution["scanner"].behaviors
    content {
      path_pattern               = ordered_cache_behavior.value.path
      allowed_methods            = local.behavior_methods[try(ordered_cache_behavior.value.methods, "read")]
      cached_methods             = ["GET", "HEAD"]
      compress                   = ordered_cache_behavior.value.cachePolicy != "no-store"
      target_origin_id           = try(ordered_cache_behavior.value.origin, "scanner-origin")
      viewer_protocol_policy     = ordered_cache_behavior.value.viewerProtocolPolicy
      cache_policy_id            = local.cache_policy_ids[ordered_cache_behavior.value.cachePolicy]
      response_headers_policy_id = local.response_headers_ids[ordered_cache_behavior.value.responseHeadersPolicy]
      origin_request_policy_id   = local.origin_request_ids[ordered_cache_behavior.value.originRequestPolicy]
    }
  }
  web_acl_id = local.web_acl_ids[local.distribution["scanner"].webAcl]
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/scanner/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-scanner"
    "peaket.io/distribution" = "scanner"
  }
}

resource "aws_cloudfront_distribution" "developers" {
  comment = "PEAKET developers (F-09-4)"
  enabled = true
  aliases = local.distribution["developers"].hosts
  origin {
    domain_name = var.origin_domain_name
    origin_id   = "developers-origin"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.edge.tls.originProtocolPolicy
      origin_ssl_protocols   = local.edge.tls.originSslProtocols
    }
  }
  default_cache_behavior {
    allowed_methods            = local.behavior_methods[try(local.distribution["developers"].defaultBehavior.methods, "read")]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "developers-origin"
    viewer_protocol_policy     = local.distribution["developers"].defaultBehavior.viewerProtocolPolicy
    cache_policy_id            = local.cache_policy_ids[local.distribution["developers"].defaultBehavior.cachePolicy]
    response_headers_policy_id = local.response_headers_ids[local.distribution["developers"].defaultBehavior.responseHeadersPolicy]
    origin_request_policy_id   = local.origin_request_ids[local.distribution["developers"].defaultBehavior.originRequestPolicy]
  }
  dynamic "logging_config" {
    for_each = var.cloudfront_log_bucket_domain_name == "" ? [] : [1]
    content {
      bucket          = var.cloudfront_log_bucket_domain_name
      include_cookies = false
      prefix          = "cloudfront/developers/"
    }
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    acm_certificate_arn      = var.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = {
    Name                     = "peaket-developers"
    "peaket.io/distribution" = "developers"
  }
}
