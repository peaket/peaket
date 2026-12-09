// 화면 텔레메트리 수집기를 kind 무대에 올리는 데 쓰는 순수 함수들(F-01-12-kind, OPS-070, ADR-0439).
// 정본: docs/verification.md V-T56 ⑤, docs/api/guidelines.md §9, docs/infra.md §3·§4.1, docs/observability.md §1·§8·§11,
//       계획 docs/review/plans/F-01-12-kind.md §5.1~§5.3.
// cluster.mjs telemetry-ingest와 시험(tools/local/e2e/telemetry-ingress.e2e.mjs)이 이 모듈만 쓴다.
// - telemetryOverlay: deploy/gateways 객체에서 gw-fan-telemetry 라우트의 백엔드를 실제 수집기(observability/telemetry-ingest:8080)로
//   되돌리고 observability 네임스페이스의 ReferenceGrant를 함께 돌려준다(로컬 덧씌우기가 대역·ReferenceGrant 제거를 하므로).
// - telemetryEchoRoute: 같은 라우트를 대역 백엔드(gateway-echo)로 되돌려 게이트웨이 몫만 보는 시험(K1·K2)이 쓴다.
// - telemetryHelmArgs·telemetryBuildArgs: 공용 차트 값 둘과 수집기 Dockerfile 인자(명령·시험이 대조한다).
// 입력은 바꾸지 않고, 두 번 적용해도 같은 결과다.
import { GATEWAY_ECHO } from './gateway-objects.mjs';

/** 수집기의 이름·네임스페이스·포트·이미지·Prometheus 일 이름(계획 §5.1 공개 상수). 시험 S1이 값을 대조한다 */
export const TELEMETRY = Object.freeze({
  route: 'gw-fan-telemetry',
  namespace: 'observability',
  service: 'telemetry-ingest',
  image: 'peaket/telemetry-ingest:local',
  app: 'telemetry-ingest',
  appPort: 8080,
  managementPort: 9464,
  prometheusJob: 'telemetry-ingest',
});

/** ReferenceGrant(수집기 Service를 게이트웨이 라우트·정책이 가리키도록 허락한다, 00-common.yaml) */
const GRANT = Object.freeze({ namespace: TELEMETRY.namespace, name: 'peaket-gateways' });

const clone = (value) => JSON.parse(JSON.stringify(value));
const realRef = () => ({ group: '', kind: 'Service', name: TELEMETRY.service, namespace: TELEMETRY.namespace, port: TELEMETRY.appPort });
const echoRef = () => ({ group: '', kind: 'Service', name: GATEWAY_ECHO.name, port: GATEWAY_ECHO.port });

/** 라우트·ReferenceGrant를 찾는다. 없으면 무엇을 확인해야 하는지 알리며 던진다 */
function findObjects(objects, { grant = false } = {}) {
  if (!Array.isArray(objects)) throw new Error('deploy/gateways의 객체 배열이 필요하다(readGatewayObjects)');
  const route = objects.find((o) => o?.kind === 'HTTPRoute' && o.metadata?.name === TELEMETRY.route);
  if (!route) throw new Error(`deploy/gateways에 ${TELEMETRY.route} HTTPRoute가 없다(원천 deploy/gateways/routes/gw-fan.yaml을 확인한다)`);
  if (!grant) return { route };
  const found = objects.find((o) => o?.kind === 'ReferenceGrant' && o.metadata?.namespace === GRANT.namespace && o.metadata?.name === GRANT.name);
  if (!found) throw new Error(`deploy/gateways에 ReferenceGrant ${GRANT.namespace}/${GRANT.name}가 없다(00-common.yaml의 observability 허락을 확인한다)`);
  return { route, grant: found };
}

/** 라우트 사본의 모든 백엔드를 ref()로 바꾼다. 백엔드가 하나도 없으면 던진다 */
function withBackends(route, ref) {
  const copy = clone(route);
  let count = 0;
  for (const rule of copy.spec?.rules ?? []) {
    if (!rule.backendRefs) continue;
    rule.backendRefs = rule.backendRefs.map(() => ref());
    count += rule.backendRefs.length;
  }
  if (count === 0) throw new Error(`${TELEMETRY.route} 라우트에 백엔드가 없다(원천 라우트 규칙을 확인한다)`);
  return copy;
}

/**
 * 실제 수집기 덧씌우기: [HTTPRoute, ReferenceGrant]. 클러스터에 server-side apply할 객체 목록이다.
 * @param {Array<Record<string, any>>} objects deploy/gateways의 객체(readGatewayObjects)
 * @returns {Array<Record<string, any>>}
 */
export function telemetryOverlay(objects) {
  const { route, grant } = findObjects(objects, { grant: true });
  return [withBackends(route, realRef), clone(grant)];
}

/**
 * 대역 백엔드로 되돌린 라우트 하나(게이트웨이 몫만 보는 K1·K2가 적용한다). 모든 백엔드가 gateway-echo다
 * @param {Array<Record<string, any>>} objects deploy/gateways의 객체(readGatewayObjects)
 * @returns {Record<string, any>}
 */
export function telemetryEchoRoute(objects) {
  const { route } = findObjects(objects);
  return withBackends(route, echoRef);
}

/**
 * 헬름 인자: 공용 차트에 배포 단위 기본 값·로컬 환경 값을 차례로 준다(계획 §5.2 ④).
 * @param {string} root 저장소 뿌리
 * @returns {string[]}
 */
export function telemetryHelmArgs(root) {
  return [
    'upgrade',
    '--install',
    'telemetry-ingest',
    `${root}/deploy/charts/peaket-service`,
    '-n',
    TELEMETRY.namespace,
    '-f',
    `${root}/deploy/workloads/telemetry-ingest/values.yaml`,
    '-f',
    `${root}/deploy/envs/local/telemetry-ingest.yaml`,
    '--wait',
    '--timeout=300s',
  ];
}

/**
 * Docker 인자: 수집기 Dockerfile로 이미지 하나를 만든다(빌드 맥락은 저장소 뿌리, 계획 §5.2 ②).
 * @param {string} root 저장소 뿌리
 * @returns {string[]}
 */
export function telemetryBuildArgs(root) {
  return ['build', '-f', `${root}/services/telemetry-ingest/Dockerfile`, '-t', TELEMETRY.image, root];
}
