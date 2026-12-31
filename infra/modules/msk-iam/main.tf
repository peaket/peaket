# 생성 파일이다. 손으로 고치지 않는다(원천 deploy/data/peaket-data.yaml mskIam, node tools/ci/kafka-acl.mjs --write).
# 연결(Connect)과 멱등 쓰기는 클러스터 자원에, 나머지는 토픽·그룹마다 하나씩 준다(AWS가 정한 동작별 자원). ARN의 별표는 클러스터의 고유 번호(만들 때 정해짐) 자리다.
locals {
  iam = jsondecode(file("${path.module}/iam-plan.json"))
  # 환경 이름과 제어 토픽 그룹의 파드 이름(정책에서는 별표, ADR-0570)을 뺀 뒤에도 남은 자리 표시자
  placeholders = distinct(regexall("<[a-z]+>", join(" ", flatten([for w in local.iam.workloads : [for entries in values(w.clusters) : [for e in entries : replace(replace(try(e.group, e.topic, ""), "<env>", var.environment), "/-<pod>\\.control\\.(settings|sessions-terminated)$/", "")]]]))))
}

# 자리 표시자가 남은 권한은 어떤 그룹과도 맞지 않는다. 만들기 전에 계획에서 멈춘다.
resource "terraform_data" "no_placeholders" {
  lifecycle {
    precondition {
      condition     = length(local.placeholders) == 0
      error_message = "소비자 그룹 이름에 자리 표시자가 남았다: ${join(", ", local.placeholders)} (docs/devops.md §9.4)"
    }
  }
}

resource "aws_iam_role" "purchase_svc_outbox_relay_pod_identity" {
  name = "peaket-purchase-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "purchase_svc_outbox_relay_msk" {
  name = "peaket-msk-purchase-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-purchase-svc-outbox-relay" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "purchase_svc_outbox_relay_msk" {
  name = "peaket-msk-purchase-svc-outbox-relay-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-accessed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.purchase-sessions",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/purchase-svc-*.control.settings",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "purchase_svc_outbox_relay_msk" {
  role       = aws_iam_role.purchase_svc_outbox_relay_msk.name
  policy_arn = aws_iam_policy.purchase_svc_outbox_relay_msk.arn
}

resource "aws_iam_role" "purchase_svc_pod_identity" {
  name = "peaket-purchase-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "purchase_svc_msk" {
  name = "peaket-msk-purchase-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-purchase-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "purchase_svc_msk" {
  name = "peaket-msk-purchase-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-merged",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.purchase-svc-account-merge.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.purchase-svc-hold-ledger.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.purchase-svc-order-saga.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/purchase-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/purchase-svc-*.control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.purchase",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "purchase_svc_msk" {
  role       = aws_iam_role.purchase_svc_msk.name
  policy_arn = aws_iam_policy.purchase_svc_msk.arn
}

resource "aws_iam_role" "queue_svc_pod_identity" {
  name = "peaket-queue-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "queue_svc_msk" {
  name = "peaket-msk-queue-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-queue-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "queue_svc_msk" {
  name = "peaket-msk-queue-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.purchase-sessions",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/support.cases-requested",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.queue-svc.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/queue-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/queue-svc-*.control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.queue",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "queue_svc_msk" {
  role       = aws_iam_role.queue_svc_msk.name
  policy_arn = aws_iam_policy.queue_svc_msk.arn
}

resource "aws_iam_role" "core_svc_pod_identity" {
  name = "peaket-core-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "core_svc_msk" {
  name = "peaket-msk-core-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-core-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "core_svc_msk" {
  name = "peaket-msk-core-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.ad-consents-changed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.verifications-expiring",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.new-device-logins",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.settlements",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.tickets",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-merged",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.login-methods-changed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.core-svc-notify.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.core-svc.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/core-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/core-svc-*.control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "core_svc_msk" {
  role       = aws_iam_role.core_svc_msk.name
  policy_arn = aws_iam_policy.core_svc_msk.arn
}

resource "aws_iam_role" "core_webhook_dispatcher_pod_identity" {
  name = "peaket-core-webhook-dispatcher"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "core_webhook_dispatcher_msk" {
  name = "peaket-msk-core-webhook-dispatcher"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-core-webhook-dispatcher" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "core_webhook_dispatcher_msk" {
  name = "peaket-msk-core-webhook-dispatcher-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/core-webhook-dispatcher-*.control.settings",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "core_webhook_dispatcher_msk" {
  role       = aws_iam_role.core_webhook_dispatcher_msk.name
  policy_arn = aws_iam_policy.core_webhook_dispatcher_msk.arn
}

resource "aws_iam_role" "ops_svc_pod_identity" {
  name = "peaket-ops-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "ops_svc_msk" {
  name = "peaket-msk-ops-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-ops-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "ops_svc_msk" {
  name = "peaket-msk-ops-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-accessed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/ops.command-events",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/support.cases-requested",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.ops-svc.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.ops-svc-data-access.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.ops-svc-data-erasure.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/ops-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/ops-svc-*.control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ops_svc_msk" {
  role       = aws_iam_role.ops_svc_msk.name
  policy_arn = aws_iam_policy.ops_svc_msk.arn
}

resource "aws_iam_role" "trust_svc_pod_identity" {
  name = "peaket-trust-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "trust_svc_msk" {
  name = "peaket-msk-trust-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-trust-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "trust_svc_msk" {
  name = "peaket-msk-trust-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/trust-svc-*.control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-candidates",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/peaket.trust-svc.reassess.${var.environment}",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "trust_svc_msk" {
  role       = aws_iam_role.trust_svc_msk.name
  policy_arn = aws_iam_policy.trust_svc_msk.arn
}

resource "aws_iam_role" "identity_svc_pod_identity" {
  name = "peaket-identity-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "identity_svc_msk" {
  name = "peaket-msk-identity-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-identity-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "identity_svc_msk" {
  name = "peaket-msk-identity-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/identity-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/identity-svc-*.control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "identity_svc_msk" {
  role       = aws_iam_role.identity_svc_msk.name
  policy_arn = aws_iam_policy.identity_svc_msk.arn
}

resource "aws_iam_role" "payment_svc_pod_identity" {
  name = "peaket-payment-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "payment_svc_msk" {
  name = "peaket-msk-payment-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-payment-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "payment_svc_msk" {
  name = "peaket-msk-payment-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/payment-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/payment-svc-*.control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "payment_svc_msk" {
  role       = aws_iam_role.payment_svc_msk.name
  policy_arn = aws_iam_policy.payment_svc_msk.arn
}

resource "aws_iam_role" "ticket_svc_pod_identity" {
  name = "peaket-ticket-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "ticket_svc_msk" {
  name = "peaket-msk-ticket-svc"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-ticket-svc" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "ticket_svc_msk" {
  name = "peaket-msk-ticket-svc-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/ticket-svc-*.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/ticket-svc-*.control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ticket_svc_msk" {
  role       = aws_iam_role.ticket_svc_msk.name
  policy_arn = aws_iam_policy.ticket_svc_msk.arn
}

resource "aws_iam_role" "realtime_gw_pod_identity" {
  name = "peaket-realtime-gw"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "realtime_gw_msk" {
  name = "peaket-msk-realtime-gw"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-realtime-gw" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "realtime_gw_msk" {
  name = "peaket-msk-realtime-gw-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/realtime-gw-*.control.settings",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "realtime_gw_msk" {
  role       = aws_iam_role.realtime_gw_msk.name
  policy_arn = aws_iam_policy.realtime_gw_msk.arn
}

resource "aws_iam_role" "admission_ctrl_pod_identity" {
  name = "peaket-admission-ctrl"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "admission_ctrl_msk" {
  name = "peaket-msk-admission-ctrl"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-admission-ctrl" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "admission_ctrl_msk" {
  name = "peaket-msk-admission-ctrl-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/admission-ctrl-*.control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/ops.command-events",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "admission_ctrl_msk" {
  role       = aws_iam_role.admission_ctrl_msk.name
  policy_arn = aws_iam_policy.admission_ctrl_msk.arn
}

resource "aws_iam_role" "core_svc_outbox_relay_pod_identity" {
  name = "peaket-core-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "core_svc_outbox_relay_msk" {
  name = "peaket-msk-core-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-core-svc-outbox-relay" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "core_svc_outbox_relay_msk" {
  name = "peaket-msk-core-svc-outbox-relay-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-accessed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/support.cases-requested",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/core-svc-*.control.settings",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "core_svc_outbox_relay_msk" {
  role       = aws_iam_role.core_svc_outbox_relay_msk.name
  policy_arn = aws_iam_policy.core_svc_outbox_relay_msk.arn
}

resource "aws_iam_role" "identity_svc_outbox_relay_pod_identity" {
  name = "peaket-identity-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "identity_svc_outbox_relay_msk" {
  name = "peaket-msk-identity-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-identity-svc-outbox-relay" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "identity_svc_outbox_relay_msk" {
  name = "peaket-msk-identity-svc-outbox-relay-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-merged",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.login-methods-changed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.ad-consents-changed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.verifications-expiring",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.new-device-logins",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "identity_svc_outbox_relay_msk" {
  role       = aws_iam_role.identity_svc_outbox_relay_msk.name
  policy_arn = aws_iam_policy.identity_svc_outbox_relay_msk.arn
}

resource "aws_iam_role" "ops_svc_outbox_relay_pod_identity" {
  name = "peaket-ops-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "ops_svc_outbox_relay_msk" {
  name = "peaket-msk-ops-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-ops-svc-outbox-relay" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "ops_svc_outbox_relay_msk" {
  name = "peaket-msk-ops-svc-outbox-relay-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ops_svc_outbox_relay_msk" {
  role       = aws_iam_role.ops_svc_outbox_relay_msk.name
  policy_arn = aws_iam_policy.ops_svc_outbox_relay_msk.arn
}

resource "aws_iam_role" "payment_svc_outbox_relay_pod_identity" {
  name = "peaket-payment-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "payment_svc_outbox_relay_msk" {
  name = "peaket-msk-payment-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-payment-svc-outbox-relay" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "payment_svc_outbox_relay_msk" {
  name = "peaket-msk-payment-svc-outbox-relay-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.settlements",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "payment_svc_outbox_relay_msk" {
  role       = aws_iam_role.payment_svc_outbox_relay_msk.name
  policy_arn = aws_iam_policy.payment_svc_outbox_relay_msk.arn
}

resource "aws_iam_role" "ticket_svc_outbox_relay_pod_identity" {
  name = "peaket-ticket-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "ticket_svc_outbox_relay_msk" {
  name = "peaket-msk-ticket-svc-outbox-relay"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-ticket-svc-outbox-relay" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "ticket_svc_outbox_relay_msk" {
  name = "peaket-msk-ticket-svc-outbox-relay-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/audit.data-erased",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.tickets",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ticket_svc_outbox_relay_msk" {
  role       = aws_iam_role.ticket_svc_outbox_relay_msk.name
  policy_arn = aws_iam_policy.ticket_svc_outbox_relay_msk.arn
}

resource "aws_iam_role" "ops_svc_bot_sample_pod_identity" {
  name = "peaket-ops-svc-bot-sample"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "ops_svc_bot_sample_msk" {
  name = "peaket-msk-ops-svc-bot-sample"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-ops-svc-bot-sample" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "ops_svc_bot_sample_msk" {
  name = "peaket-msk-ops-svc-bot-sample-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-verdicts",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.queue",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/peaket.ops-svc-bot-sample.${var.environment}",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ops_svc_bot_sample_msk" {
  role       = aws_iam_role.ops_svc_bot_sample_msk.name
  policy_arn = aws_iam_policy.ops_svc_bot_sample_msk.arn
}

resource "aws_iam_role" "ops_rt_pod_identity" {
  name = "peaket-ops-rt"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "ops_rt_msk" {
  name = "peaket-msk-ops-rt"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-ops-rt" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "ops_rt_msk" {
  name = "peaket-msk-ops-rt-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.tickets",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.ops-rt.${var.environment}",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/peaket.ops-rt.${var.environment}",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "ops_rt_msk" {
  role       = aws_iam_role.ops_rt_msk.name
  policy_arn = aws_iam_policy.ops_rt_msk.arn
}

resource "aws_iam_role" "analytics_ingest_pod_identity" {
  name = "peaket-analytics-ingest"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "analytics_ingest_msk" {
  name = "peaket-msk-analytics-ingest"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-analytics-ingest" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "analytics_ingest_msk" {
  name = "peaket-msk-analytics-ingest-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.tickets",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.purchase-sessions",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.settlements",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/identity.accounts-merged",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.analytics-ingest.${var.environment}",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/peaket.analytics-ingest.${var.environment}",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "analytics_ingest_msk" {
  role       = aws_iam_role.analytics_ingest_msk.name
  policy_arn = aws_iam_policy.analytics_ingest_msk.arn
}

resource "aws_iam_role" "inv_ingest_pod_identity" {
  name = "peaket-inv-ingest"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "inv_ingest_msk" {
  name = "peaket-msk-inv-ingest"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-inv-ingest" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "inv_ingest_msk" {
  name = "peaket-msk-inv-ingest-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.tickets",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/trade.purchase-sessions",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/peaket.inv-ingest.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/inv-ingest",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-verdicts",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/investigation.requests",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/peaket.inv-ingest.${var.environment}",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/inv-ingest",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "inv_ingest_msk" {
  role       = aws_iam_role.inv_ingest_msk.name
  policy_arn = aws_iam_policy.inv_ingest_msk.arn
}

resource "aws_iam_role" "trust_reassess_pod_identity" {
  name = "peaket-trust-reassess"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "trust_reassess_msk" {
  name = "peaket-msk-trust-reassess"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-trust-reassess" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "trust_reassess_msk" {
  name = "peaket-msk-trust-reassess-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.behavior",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-candidates",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["telemetry"]}/*/peaket.trust-reassess.${var.environment}",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "trust_reassess_msk" {
  role       = aws_iam_role.trust_reassess_msk.name
  policy_arn = aws_iam_policy.trust_reassess_msk.arn
}

resource "aws_iam_role" "rt_pulse_pod_identity" {
  name = "peaket-rt-pulse"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "rt_pulse_msk" {
  name = "peaket-msk-rt-pulse"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-rt-pulse" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "rt_pulse_msk" {
  name = "peaket-msk-rt-pulse-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["telemetry"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["telemetry"]}/*/telemetry.trust-verdicts",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "rt_pulse_msk" {
  role       = aws_iam_role.rt_pulse_msk.name
  policy_arn = aws_iam_policy.rt_pulse_msk.arn
}

resource "aws_iam_role" "schema_registry_pod_identity" {
  name = "peaket-schema-registry"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
    }]
  })
}

resource "aws_iam_role" "schema_registry_msk" {
  name = "peaket-msk-schema-registry"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${var.account_id}:role/peaket-schema-registry" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "schema_registry_msk" {
  name = "peaket-msk-schema-registry-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:cluster/${var.cluster_names["trade-control"]}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeTopic", "kafka-cluster:ReadData", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/${var.cluster_names["trade-control"]}/*/_schemas",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:DescribeGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/${var.cluster_names["trade-control"]}/*/schema-registry",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "schema_registry_msk" {
  role       = aws_iam_role.schema_registry_msk.name
  policy_arn = aws_iam_policy.schema_registry_msk.arn
}
