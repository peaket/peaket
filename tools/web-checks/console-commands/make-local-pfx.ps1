# PEAKET 관제 콘솔 HTTPS 무대용 localhost PFX를 만든다(Windows PowerShell 5.1, 관리자 권한 불필요).
# 만든 PFX는 .cache/peaket-tools/에 두고 커밋하지 않는다(.cache/는 .gitignore).
# 기본 암호 'peaket-local'은 로컬 시험용 공개 값이다(비밀로 쓰지 않는다).
# Linux/CI는 console-commands/README.md의 openssl 절차를 쓴다.
[CmdletBinding()]
param(
  [string]$OutDir,
  [string]$Passphrase = 'peaket-local',
  [string]$DnsName = 'localhost'
)

$ErrorActionPreference = 'Stop'

# console-commands -> web-checks -> tools -> 저장소 뿌리
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
if (-not $OutDir) { $OutDir = Join-Path $repo '.cache/peaket-tools' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$pfx = Join-Path $OutDir 'peaket-localhost.pfx'
# 공개 인증서(PEM, 개인키 없음). 무대의 node 요청이 검증을 끄지 않고 이 인증서만 믿는다(stage.mjs, stage-client.mjs)
$crt = Join-Path $OutDir 'peaket-localhost.crt'

$cert = New-SelfSignedCertificate `
  -DnsName $DnsName `
  -CertStoreLocation 'Cert:\CurrentUser\My' `
  -NotAfter (Get-Date).AddYears(2) `
  -KeyAlgorithm RSA `
  -KeyLength 2048 `
  -KeyExportPolicy Exportable `
  -HashAlgorithm SHA256 `
  -FriendlyName 'PEAKET local HTTPS stage'

try {
  $secure = ConvertTo-SecureString -String $Passphrase -AsPlainText -Force
  Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $secure | Out-Null
  # PEM은 64자 줄의 base64를 BEGIN/END 줄로 감싼다(Export-Certificate는 DER만 낸다)
  $b64 = [Convert]::ToBase64String($cert.RawData)
  $pem = @('-----BEGIN CERTIFICATE-----')
  for ($i = 0; $i -lt $b64.Length; $i += 64) { $pem += $b64.Substring($i, [Math]::Min(64, $b64.Length - $i)) }
  $pem += '-----END CERTIFICATE-----'
  [IO.File]::WriteAllText($crt, (($pem -join "`n") + "`n"), [Text.Encoding]::ASCII)
} finally {
  # 개인키가 CurrentUser 저장소에 남지 않게 지운다(PFX 파일만 쓴다)
  Remove-Item -Path "Cert:\CurrentUser\My\$($cert.Thumbprint)" -Force -ErrorAction SilentlyContinue
}

Write-Host "PFX: $pfx"
Write-Host "CRT: $crt"
Write-Host "암호: $Passphrase (로컬 시험용, 비밀 아님)"
Write-Host ''
Write-Host 'HTTPS 무대 실행:'
Write-Host '  $env:PEAKET_CONSOLE_COMMANDS_HTTPS=1'
Write-Host "  `$env:PEAKET_PREVIEW_TLS_PFX='$pfx'"
Write-Host "  `$env:PEAKET_PREVIEW_TLS_PFX_PASSPHRASE='$Passphrase'"
Write-Host "  `$env:PEAKET_PREVIEW_TLS_CA='$crt'"
