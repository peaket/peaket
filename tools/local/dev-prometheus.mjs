// 호스트 개발 스택의 지표 저장소(Prometheus). dev-stack.mjs가 서비스를 띄우기 전에 부른다.
// - 서비스는 호스트에서 돌고 Prometheus만 컨테이너다. 서비스의 관리 포트(/metrics)를 5초마다 읽어 쌓고, 관제 대시보드의 그래프가 여기서 읽는다
// - 이미지는 로컬 kind와 같은 고정 판이고, 기록 규칙은 운영 원본(아래 RULES)에서 꺼낸다. 경보를 받을 곳이 없어 경보 규칙은 뺀다
// - 저장소·카프카·서버의 내보내기 도구는 띄우지 않는다. 그래서 관제 '포화도 요약'은 이벤트 루프만 값이 나온다
// - 관제의 T-30분 점검이 읽는 저장소·화면·배포 값은 dev-readiness.mjs가 재서 낸다
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

export const PROMETHEUS_VOLUME = 'peaket-dev-prometheus-data';
const HOST = 'host.docker.internal';
const RULES = ['slo-onsale.yaml', 'readiness.yaml', 'freeze.yaml'].map((name) => `deploy/platform/observability/rules/${name}`);
/** 로컬에 없는 것(온콜 호출, 인증서)을 보는 규칙은 로컬에서 잰 값으로 바꾼다 */
const LOCAL_RECORDS = {
  'peaket:readiness:oncall_test': 'min(peaket_local_alert_inbox_ready)',
  'peaket:readiness:credentials': 'min(peaket_local_signing_keys_ready)',
};
const LOCAL_OBSERVABILITY = 'deploy/local/observability.yaml';

/**
 * 설정 파일. targets는 서비스 이름(운영의 app 이름표) → 호스트의 관리 포트다.
 * pod 이름표는 운영에서 쿠버네티스가 붙인다. 관제의 명령 적용 확인이 이것으로 '살아 있는 파드마다 적용한 판'을 견줘서, 없으면 늘 '확인할 수 없음'이 된다
 */
export function prometheusConfig(targets) {
  return {
    global: { scrape_interval: '5s', evaluation_interval: '5s' },
    rule_files: ['/etc/prometheus/rules.yaml'],
    scrape_configs: [{ job_name: 'services', static_configs: Object.entries(targets).map(([app, port]) => ({ targets: [`${HOST}:${port}`], labels: { app, pod: `${app}-local` } })) }],
  };
}

/** 운영 규칙 파일들(PrometheusRule)에서 기록 규칙만 꺼내 로컬 값으로 바꿀 것을 바꾼다 */
export function recordingRules(sources) {
  const localized = (r) => (LOCAL_RECORDS[r.record] ? { ...r, expr: LOCAL_RECORDS[r.record] } : r);
  const groups = sources.flatMap((source) => parse(source).spec.groups).map((g) => ({ ...g, rules: g.rules.filter((r) => r.record).map(localized) }));
  return { groups: groups.filter((g) => g.rules.length > 0) };
}

export function prometheusImage(observabilityYaml) {
  const image = observabilityYaml.match(/image:\s*(prom\/prometheus:\S+@sha256:[0-9a-f]{64})/)?.[1];
  if (!image) throw new Error(`${LOCAL_OBSERVABILITY}에서 Prometheus 이미지를 찾지 못했다`);
  return image;
}

/** docker run 인자(이름 앞까지는 dev-stack.mjs가 붙인다) */
export function prometheusRunArgs({ port, configDir, image }) {
  return [
    '-p', `127.0.0.1:${port}:9090`,
    '--memory', '512m',
    '--add-host', `${HOST}:host-gateway`,
    '-v', `${configDir}:/etc/prometheus:ro`,
    '-v', `${PROMETHEUS_VOLUME}:/prometheus`,
    image,
    '--config.file=/etc/prometheus/prometheus.yml',
    '--storage.tsdb.path=/prometheus',
    // 관제 그래프는 15분, 걸린 자동 조치는 6시간을 되돌아본다
    '--storage.tsdb.retention.time=1d',
    '--storage.tsdb.retention.size=512MB',
  ];
}

/** 설정과 규칙 파일을 쓰고 docker run 인자를 돌려준다 */
export function preparePrometheus({ root, dir, port, targets }) {
  const read = (path) => readFileSync(join(root, path), 'utf8');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'prometheus.yml'), stringify(prometheusConfig(targets)));
  writeFileSync(join(dir, 'rules.yaml'), stringify(recordingRules(RULES.map(read))));
  return prometheusRunArgs({ port, configDir: dir, image: prometheusImage(read(LOCAL_OBSERVABILITY)) });
}
