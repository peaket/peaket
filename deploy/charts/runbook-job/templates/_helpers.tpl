{{/* 비상 런북 Job 차트의 공용 조각(F-02-7-t3, 계획 §3.1). peaket-service의 이미지·라벨·공인 443 조각을 이름만 바꿔 옮겼다 */}}

{{- define "runbook-job.fullname" -}}
{{- printf "%s-runbook-job" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "runbook-job.labels" -}}
app.kubernetes.io/name: runbook-job
app.kubernetes.io/part-of: peaket
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/* 이미지는 다이제스트로만 고정한다. 로컬·CI 태그 예외를 두지 않는다(Kyverno verifyDigest, F-02-7-t3) */}}
{{- define "runbook-job.image" -}}
{{- $repo := required "image.repository가 필요하다(비상 런북 이미지)" .Values.image.repository -}}
{{- $digest := required "image.digest가 필요하다(비상 런북 이미지는 다이제스트로 고정한다)" .Values.image.digest -}}
{{- if not (regexMatch "^sha256:[0-9a-f]{64}$" $digest) -}}{{- fail "image.digest는 sha256:<64자리 16진수>여야 한다" -}}{{- end -}}
{{- printf "%s@%s" $repo $digest -}}
{{- end -}}

{{/* 공인 주소의 TCP 443만 연다(docs/infra.md §9 대역 정책, peaket-service의 peaket.egressRules와 같은 목록).
    사설·루프백·링크 로컬(메타데이터 169.254.169.254 포함)·CGNAT·멀티캐스트·예약 대역은 except로 뺀다 */}}
{{- define "runbook-job.publicHttps" -}}
- to:
    - ipBlock:
        cidr: 0.0.0.0/0
        except:
          - 0.0.0.0/8
          - 10.0.0.0/8
          - 100.64.0.0/10
          - 127.0.0.0/8
          - 169.254.0.0/16
          - 172.16.0.0/12
          - 192.0.0.0/24
          - 192.0.2.0/24
          - 192.168.0.0/16
          - 198.18.0.0/15
          - 198.51.100.0/24
          - 203.0.113.0/24
          - 224.0.0.0/4
          - 240.0.0.0/4
    - ipBlock:
        cidr: "::/0"
        except:
          # IPv4 사상 대역(::ffff:0:0/96)은 API 서버가 ::/0의 부분 대역으로 보지 않아 넣지 못한다.
          # 그 주소는 IPv4로 나가 위 IPv4 규칙을 받는다(peaket-service 코드 리뷰, 2026-11-09)
          - "::1/128"
          - "64:ff9b::/96"
          - "64:ff9b:1::/48"
          - "100::/64"
          - "2001::/32"
          - "2001:db8::/32"
          - "2002::/16"
          - "fc00::/7"
          - "fe80::/10"
          - "ff00::/8"
  ports:
    - { protocol: TCP, port: 443 }
{{- end -}}
