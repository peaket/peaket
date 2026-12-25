{{- define "peaket-access-log.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "peaket-access-log.fullname" -}}
{{- if contains (include "peaket-access-log.name" .) .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name (include "peaket-access-log.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "peaket-access-log.labels" -}}
app.kubernetes.io/name: {{ include "peaket-access-log.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: peaket
app.kubernetes.io/managed-by: {{ .Release.Service }}
peaket.io/component: access-log
{{- end -}}

{{- define "peaket-access-log.image" -}}
{{- printf "%s:%s" .Values.image.repository .Values.image.tag -}}
{{- end -}}

{{/*
작업 하나의 PodTemplateSpec. ctx는 루트, mode는 reconcile|anchor|copy|restore, extraArgs는 날짜 같은 추가 인자다.
*/}}
{{- define "peaket-access-log.jobSpec" -}}
{{- $ctx := .ctx -}}
{{- $mode := .mode -}}
{{- $extra := .extraArgs | default list -}}
restartPolicy: OnFailure
automountServiceAccountToken: false
serviceAccountName: {{ $ctx.Values.serviceAccount.name }}
priorityClassName: {{ $ctx.Values.priorityClassName }}
nodeSelector:
  {{- toYaml $ctx.Values.nodeSelector | nindent 2 }}
tolerations:
  {{- toYaml $ctx.Values.tolerations | nindent 2 }}
securityContext:
  {{- toYaml $ctx.Values.podSecurityContext | nindent 2 }}
containers:
  - name: job
    image: {{ include "peaket-access-log.image" $ctx }}
    imagePullPolicy: {{ $ctx.Values.image.pullPolicy }}
    command: ["/bin/sh", "/opt/peaket/run-job.sh"]
    args:
      - {{ $mode | quote }}
      {{- range $extra }}
      - {{ . | quote }}
      {{- end }}
    env:
      - name: PEAKET_JOB_NAME
        value: {{ printf "%s-%s" (include "peaket-access-log.fullname" $ctx) $mode | quote }}
      - name: PEAKET_METRICS_FILE
        value: /tmp/access-log-metrics.prom
      - name: PEAKET_CLICKHOUSE_URL
        value: {{ $ctx.Values.targets.clickhouse.url | quote }}
      - name: NODE_EXTRA_CA_CERTS
        value: /etc/peaket/store-ca/ca.crt
      - name: PEAKET_CLICKHOUSE_USER
        value: {{ $ctx.Values.targets.clickhouse.user | quote }}
      - name: PEAKET_ENVOY_URL
        value: {{ $ctx.Values.targets.envoy.url | quote }}
      - name: PEAKET_ENVOY_INGRESS_QUERY
        value: {{ $ctx.Values.targets.envoy.ingressQuery | quote }}
      - name: PEAKET_ENVOY_DAY_QUERY
        value: {{ $ctx.Values.targets.envoy.dayIngressQuery | quote }}
      - name: PEAKET_BUCKET_ENDPOINT
        value: {{ $ctx.Values.targets.bucket.endpoint | quote }}
      - name: PEAKET_BUCKET_NAME
        value: {{ $ctx.Values.targets.bucket.name | quote }}
      - name: PEAKET_PUSHGATEWAY_URL
        value: {{ $ctx.Values.metrics.pushgatewayUrl | quote }}
      - name: AWS_REGION
        value: {{ $ctx.Values.targets.bucket.region | quote }}
      - name: AWS_DEFAULT_REGION
        value: {{ $ctx.Values.targets.bucket.region | quote }}
      - name: PEAKET_AL_EXPORT_PASSWORD
        valueFrom:
          secretKeyRef:
            name: {{ $ctx.Values.secrets.existingSecret }}
            key: {{ $ctx.Values.secrets.clickhousePasswordKey }}
            optional: false
    securityContext:
      {{- toYaml $ctx.Values.securityContext | nindent 6 }}
    resources:
      {{- toYaml $ctx.Values.resources | nindent 6 }}
    volumeMounts:
      - name: scripts
        mountPath: /opt/peaket
        readOnly: true
      - name: tmp
        mountPath: /tmp
      - name: store-ca
        mountPath: /etc/peaket/store-ca
        readOnly: true
volumes:
  - name: scripts
    configMap:
      name: {{ include "peaket-access-log.fullname" $ctx }}-scripts
      defaultMode: 0555
  - name: tmp
    emptyDir: {}
  - name: store-ca
    configMap:
      name: {{ $ctx.Values.targets.clickhouse.caConfigMap }}
{{- end -}}
