# 생성 파일이다. 손으로 고치지 않는다(원천 deploy/data/peaket-data.yaml mskIam, node tools/ci/kafka-acl.mjs --write).
# 토픽·그룹 권한은 이름마다 하나씩 준다. ARN의 별표는 클러스터의 고유 번호(만들 때 정해짐) 자리다.
locals {
  iam = jsondecode(file("${path.module}/iam-plan.json"))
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.purchase-sessions",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-merged",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.purchase-svc-account-merge.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.purchase-svc-hold-ledger.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.purchase-svc-order-saga.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/purchase-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/purchase-svc-<pod>.control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.purchase",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.purchase-sessions",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/support.cases-requested",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.queue-svc.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/queue-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/queue-svc-<pod>.control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.queue-svc.<env>",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.new-device-logins",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.settlements",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.tickets",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-merged",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.login-methods-changed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.core-svc-notify.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.core-svc.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/core-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/core-svc-<pod>.control.sessions-terminated",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "core_svc_msk" {
  role       = aws_iam_role.core_svc_msk.name
  policy_arn = aws_iam_policy.core_svc_msk.arn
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/audit.data-accessed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/ops.command-events",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/support.cases-requested",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.ops-svc.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.ops-svc-data-access.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/ops-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/ops-svc-<pod>.control.sessions-terminated",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/trust-svc-<pod>.control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-candidates",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.trust-svc.reassess.<env>",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/identity-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/identity-svc-<pod>.control.sessions-terminated",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/payment-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/payment-svc-<pod>.control.sessions-terminated",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/ticket-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/ticket-svc-<pod>.control.sessions-terminated",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/realtime-gw-<pod>.control.settings",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/admission-ctrl-<pod>.control.settings",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/audit.data-accessed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/support.cases-requested",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/core-svc-<pod>.control.settings",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-merged",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-withdrawn",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.login-methods-changed",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.new-device-logins",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/ops.command-events",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.settlements",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.tickets",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.ops-svc-bot-sample.<env>",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.tickets",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.ops-rt.<env>",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.ops-rt.<env>",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.tickets",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.purchase-sessions",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.settlements",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/identity.accounts-merged",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.analytics-ingest.<env>",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.analytics-ingest.<env>",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.payments",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.seats",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.tickets",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.purchase-sessions",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/peaket.inv-ingest.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/inv-ingest",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/investigation.requests",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.inv-ingest.<env>",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/inv-ingest",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.behavior",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-candidates",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup", "kafka-cluster:AlterGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.trust-reassess.<env>",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.purchase",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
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
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeTopic", "kafka-cluster:ReadData", "kafka-cluster:WriteData"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/_schemas",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/schema-registry",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "schema_registry_msk" {
  role       = aws_iam_role.schema_registry_msk.name
  policy_arn = aws_iam_policy.schema_registry_msk.arn
}
