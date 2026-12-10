# 스테이징 CloudFront 배포 하나(docs/infra.md §4.1, ADR-0144 결정 3·9). 배포 여덟의 값 원천과
# WAF 규칙표·응답 헤더의 정본 판정은 F-09-4 몫이다(계획 §3.6, 감독에게 5). 이 배포는 VPC 원본으로
# 팬 NLB를 보고, 원본 구간은 HTTPS만 쓴다.

resource "aws_cloudfront_vpc_origin" "fan" {
  vpc_origin_endpoint_config {
    name                   = "${local.name_prefix}-fan"
    arn                    = aws_lb.fan.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "https-only"

    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
}

resource "aws_cloudfront_cache_policy" "no_store" {
  name        = "${local.name_prefix}-no-store"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 0

  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

resource "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "${local.name_prefix}-all-viewer"

  cookies_config {
    cookie_behavior = "all"
  }
  headers_config {
    header_behavior = "allViewer"
  }
  query_strings_config {
    query_string_behavior = "all"
  }
}

# HSTS와 `X-Content-Type-Options: nosniff`는 원본 값도 정책 값으로 덮는다(docs/infra.md §4 응답 보안 헤더).
resource "aws_cloudfront_response_headers_policy" "edge" {
  name = "${local.name_prefix}-edge"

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

    frame_options {
      frame_option = "DENY"
      override     = true
    }
  }
}

resource "aws_cloudfront_distribution" "edge" {
  comment         = "PEAKET 스테이징(F-09-1)"
  enabled         = true
  is_ipv6_enabled = true
  aliases         = [var.domain_name]
  web_acl_id      = length(var.web_acl_arns) == 0 ? null : var.web_acl_arns["edge"]

  origin {
    domain_name = aws_lb.fan.dns_name
    origin_id   = "fan"

    vpc_origin_config {
      vpc_origin_id = aws_cloudfront_vpc_origin.fan.id
    }
  }

  default_cache_behavior {
    target_origin_id           = "fan"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.no_store.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.all_viewer.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.edge.id
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.edge.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
}
