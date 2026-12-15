# 단일 노드 k3s(05-portfolio-scope §3.1 실행 무대). 공개 SSH를 열지 않고 SSM 세션으로만 들어간다.
data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_iam_role" "k3s" {
  name = "${local.name_prefix}-k3s"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "ec2.amazonaws.com" }
        Action    = "sts:AssumeRole"
      },
    ]
  })

  tags = {
    Name = "${local.name_prefix}-k3s"
  }
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.k3s.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "k3s" {
  name = "${local.name_prefix}-k3s"
  role = aws_iam_role.k3s.name
}

resource "aws_instance" "k3s" {
  ami                         = data.aws_ssm_parameter.al2023_arm64.value
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.public.id
  vpc_security_group_ids      = [aws_security_group.demo.id]
  iam_instance_profile        = aws_iam_instance_profile.k3s.name
  associate_public_ip_address = false
  user_data_replace_on_change = true

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
    instance_metadata_tags      = "disabled"
  }

  root_block_device {
    volume_size           = var.root_volume_gb
    volume_type           = "gp3"
    encrypted             = true
    delete_on_termination = true
  }

  user_data = <<-EOT
    #!/bin/bash
    set -euo pipefail
    # 단일 노드 k3s. 컨테이너 데이터 서비스는 같은 노드에 Helm 차트로 올린다.
    curl -sfL https://get.k3s.io | INSTALL_K3S_EXEC="server --disable traefik --write-kubeconfig-mode 640" sh -
    systemctl enable k3s
  EOT

  tags = {
    Name = "${local.name_prefix}-k3s"
  }
}

resource "aws_eip" "demo" {
  domain = "vpc"

  tags = {
    Name = "${local.name_prefix}-ip"
  }
}

resource "aws_eip_association" "demo" {
  instance_id   = aws_instance.k3s.id
  allocation_id = aws_eip.demo.id
}
