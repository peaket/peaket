{{- define "peaket-pgbouncer.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "peaket-pgbouncer.fullname" -}}
{{- if contains (include "peaket-pgbouncer.name" .) .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name (include "peaket-pgbouncer.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "peaket-pgbouncer.labels" -}}
app.kubernetes.io/name: {{ include "peaket-pgbouncer.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: peaket
app.kubernetes.io/component: pgbouncer
app.kubernetes.io/managed-by: {{ .Release.Service }}
peaket.io/environment: {{ .Values.environment | default "unset" }}
{{- end -}}

{{- define "peaket-pgbouncer.image" -}}
{{- if .Values.image.digest -}}
{{- printf "%s@%s" .Values.image.repository .Values.image.digest -}}
{{- else -}}
{{- printf "%s:%s" .Values.image.repository .Values.image.tag -}}
{{- end -}}
{{- end -}}

{{- define "peaket-pgbouncer.dbFullname" -}}
{{- printf "%s-%s" (include "peaket-pgbouncer.fullname" .ctx) .name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
