# MSK 클러스터 셋과 사용자 지정 설정(docs/infra.md §4 MSK 행, docs/devops.md §9.4, D-T46, ADR-0141).
# 거래·제어와 텔레메트리는 네 설정을 적고, 관측 전용은 MSK 기본값을 쓴다(요청 기록은 3등급 관측 자료다).
# 인증은 IAM(SASL/IAM)만 켠다. 기본 자격 증명·평문 리스너는 두지 않는다(ASVS 13.2.3).

resource "aws_cloudwatch_log_group" "msk" {
  name              = "/aws/msk/${local.name_prefix}"
  retention_in_days = 7
}

resource "aws_msk_configuration" "trading" {
  name           = "${local.name_prefix}-trading"
  kafka_versions = ["3.9.1"]

  server_properties = <<-EOT
    unclean.leader.election.enable=false
    auto.create.topics.enable=false
    default.replication.factor=3
    min.insync.replicas=2
  EOT
}

resource "aws_msk_configuration" "telemetry" {
  name           = "${local.name_prefix}-telemetry"
  kafka_versions = ["3.9.1"]

  server_properties = <<-EOT
    unclean.leader.election.enable=false
    auto.create.topics.enable=false
    default.replication.factor=3
    min.insync.replicas=2
  EOT
}

resource "aws_security_group" "msk" {
  name        = "${local.name_prefix}-msk"
  description = "PEAKET staging MSK brokers (SASL/IAM, TLS in transit)"
  vpc_id      = var.vpc_id
}

# 거래·제어: 브로커 6대(AZ마다 2대) [가정, 측정 뒤 확정]
resource "aws_msk_cluster" "trading" {
  count                  = var.enable_msk ? 1 : 0
  cluster_name           = local.msk_cluster_names["trade-control"]
  kafka_version          = "3.9.1"
  number_of_broker_nodes = 6

  broker_node_group_info {
    instance_type   = "kafka.m7g.large"
    client_subnets  = var.private_subnet_ids
    security_groups = [aws_security_group.msk.id]
  }

  client_authentication {
    sasl {
      iam = true
    }
  }

  encryption_info {
    encryption_in_transit {
      client_broker = "TLS"
      in_cluster    = true
    }
  }

  configuration_info {
    arn      = aws_msk_configuration.trading.arn
    revision = aws_msk_configuration.trading.latest_revision
  }

  logging_info {
    broker_logs {
      cloudwatch_logs {
        enabled   = true
        log_group = aws_cloudwatch_log_group.msk.name
      }
    }
  }
}

# 텔레메트리: 브로커 3대(AZ마다 1대)
resource "aws_msk_cluster" "telemetry" {
  count                  = var.enable_msk ? 1 : 0
  cluster_name           = local.msk_cluster_names["telemetry"]
  kafka_version          = "3.9.1"
  number_of_broker_nodes = 3

  broker_node_group_info {
    instance_type   = "kafka.m7g.large"
    client_subnets  = var.private_subnet_ids
    security_groups = [aws_security_group.msk.id]
  }

  client_authentication {
    sasl {
      iam = true
    }
  }

  encryption_info {
    encryption_in_transit {
      client_broker = "TLS"
      in_cluster    = true
    }
  }

  configuration_info {
    arn      = aws_msk_configuration.telemetry.arn
    revision = aws_msk_configuration.telemetry.latest_revision
  }

  logging_info {
    broker_logs {
      cloudwatch_logs {
        enabled   = true
        log_group = aws_cloudwatch_log_group.msk.name
      }
    }
  }
}

# 관측 전용(Tempo 쓰기 경로): 사용자 지정 설정을 붙이지 않는다(MSK 기본값, D-T46 ④)
resource "aws_msk_cluster" "observability" {
  count                  = var.enable_msk ? 1 : 0
  cluster_name           = local.msk_cluster_names["observability"]
  kafka_version          = "3.9.1"
  number_of_broker_nodes = 3

  broker_node_group_info {
    instance_type   = "kafka.m7g.large"
    client_subnets  = var.private_subnet_ids
    security_groups = [aws_security_group.msk.id]
  }

  client_authentication {
    sasl {
      iam = true
    }
  }

  encryption_info {
    encryption_in_transit {
      client_broker = "TLS"
      in_cluster    = true
    }
  }

  logging_info {
    broker_logs {
      cloudwatch_logs {
        enabled   = true
        log_group = aws_cloudwatch_log_group.msk.name
      }
    }
  }
}
