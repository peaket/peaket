locals {
  iam = jsondecode(file("${path.module}/iam-plan.json"))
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
  name = "peaket-purchase-svc-msk"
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
  name = "peaket-purchase-svc-msk-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:WriteData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect", "kafka-cluster:AlterGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/purchase-svc"]
      },
    ]
  })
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
  name = "peaket-core-svc-msk"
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
  name = "peaket-core-svc-msk-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/trade.orders"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect", "kafka-cluster:AlterGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/core-svc"]
      },
    ]
  })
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
  name = "peaket-ops-svc-msk"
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
  name = "peaket-ops-svc-msk-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/control/*/control.settings"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect", "kafka-cluster:AlterGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/control/*/ops-svc"]
      },
    ]
  })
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
  name = "peaket-queue-svc-msk"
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
  name = "peaket-queue-svc-msk-policy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:WriteData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.queue"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect", "kafka-cluster:AlterGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/queue-svc"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:WriteData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/support.cases-requested"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect", "kafka-cluster:AlterGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/queue-svc-support"]
      },
    ]
  })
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
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/trust-svc-<pod>.control.settings"]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:WriteData", "kafka-cluster:WriteDataIdempotently", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.behavior",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-verdicts",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/telemetry/*/telemetry.trust-candidates",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/telemetry/*/peaket.trust-svc.reassess.<env>",
        ]
      },
    ]
  })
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
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/payment-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/payment-svc-<pod>.control.sessions-terminated",
        ]
      },
    ]
  })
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
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/realtime-gw-<pod>.control.settings"]
      },
    ]
  })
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
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/identity-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/identity-svc-<pod>.control.sessions-terminated",
        ]
      },
    ]
  })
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
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.sessions-terminated",
        ]
      },
      {
        Effect = "Allow"
        Action = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect"]
        Resource = [
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/ticket-svc-<pod>.control.settings",
          "arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/ticket-svc-<pod>.control.sessions-terminated",
        ]
      },
    ]
  })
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
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeTopic", "kafka-cluster:Connect", "kafka-cluster:DescribeGroup"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:topic/trade-control/*/control.settings"]
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:ReadData", "kafka-cluster:DescribeGroup", "kafka-cluster:Connect"]
        Resource = ["arn:aws:kafka:${var.region}:${var.account_id}:group/trade-control/*/admission-ctrl-<pod>.control.settings"]
      },
    ]
  })
}

# MSK 전용 역할에만 토픽·소비자 그룹 정책을 붙인다. Pod Identity 역할에는 붙이지 않는다(D-T30 ①).
resource "aws_iam_role_policy_attachment" "purchase_svc_msk" {
  role       = aws_iam_role.purchase_svc_msk.name
  policy_arn = aws_iam_policy.purchase_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "core_svc_msk" {
  role       = aws_iam_role.core_svc_msk.name
  policy_arn = aws_iam_policy.core_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "ops_svc_msk" {
  role       = aws_iam_role.ops_svc_msk.name
  policy_arn = aws_iam_policy.ops_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "queue_svc_msk" {
  role       = aws_iam_role.queue_svc_msk.name
  policy_arn = aws_iam_policy.queue_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "trust_svc_msk" {
  role       = aws_iam_role.trust_svc_msk.name
  policy_arn = aws_iam_policy.trust_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "payment_svc_msk" {
  role       = aws_iam_role.payment_svc_msk.name
  policy_arn = aws_iam_policy.payment_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "realtime_gw_msk" {
  role       = aws_iam_role.realtime_gw_msk.name
  policy_arn = aws_iam_policy.realtime_gw_msk.arn
}

resource "aws_iam_role_policy_attachment" "identity_svc_msk" {
  role       = aws_iam_role.identity_svc_msk.name
  policy_arn = aws_iam_policy.identity_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "ticket_svc_msk" {
  role       = aws_iam_role.ticket_svc_msk.name
  policy_arn = aws_iam_policy.ticket_svc_msk.arn
}

resource "aws_iam_role_policy_attachment" "admission_ctrl_msk" {
  role       = aws_iam_role.admission_ctrl_msk.name
  policy_arn = aws_iam_policy.admission_ctrl_msk.arn
}
