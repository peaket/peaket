#!/usr/bin/env node
// 알림 kind 무대의 공용 시험 도우미(F-06-1 계획 §12.4·§12.5, ADR-0421 결정 2·3·5). 폴더 마디가 e2e라 시험 파일이다.
// F-06-1·F-06-8·F-06-9의 kind 시험(notify-f06x.e2e.mjs)이 이 파일을 그대로 가져다 쓴다. 공개 이름·인자·돌려주는 값을 바꾸면 세 파일을 함께 고친다.
// 무대는 BAT-087 로컬 데모 무대(클러스터 lane4-demo)이고, Docker 잠금 안에서만 켠다(계획 §12.10). 무대가 없으면 notifyStageMissing()이 까닭을 준다.
//
// 쓰는 법(시험 파일)
//   const missing = notifyStageMissing({ browser: true });       // 무대 접속 정보·kubeconfig·Playwright가 없으면 그 목록(준비 단계에서 멈춘다)
//   const stage = await applyNotifyStage({ sms: 'file' });        // core-svc에 알림 덧씌우기를 켠다. sms: 'off'·'file'(F-06-1)·'solapi-sim'(F-06-8·F-06-9 B, Solapi 흉내 서버 solapi-sim.mjs를 함께 띄운다)
//   stage.vapid                                                   // { publicKey, subject } 데모 VAPID 공개 값. 개인키는 무대 Secret notify-e2e에만 있다
//   await stage.mailLines() / stage.pushLines() / stage.smsLines() // 파일 대역 줄(JSON 객체 배열). 이번 실행의 계정 ID·주소·구독 해시로 걸러 쓴다
//   if (!keepNotifyStage()) await stage.restore();               // 파일 끝(after). PEAKET_NOTIFY_STAGE_KEEP=1이면 끄지 않는다(세 파일을 이어 돌릴 때)
//   const sub = newPushSubscription();                            // { endpoint, keys: { p256dh, auth }, privateKey, publicKey, auth, endpointHash }
//   await registerPushSubscription(accessToken, sub);             // gw-fan POST /v1/push-subscriptions(실제 등록 경로)
//   verifyVapid(line.headers.authorization, { publicKey: stage.vapid.publicKey, audience: 'https://fcm.googleapis.com', subject: stage.vapid.subject, nowMs: Date.parse(line.at) })
//   const text = decryptAes128gcm(line.body, sub);                // RFC 8291 풀기(본문 base64 글 또는 Buffer). 틀리면 던진다
//   const shown = await deliverToChromium({ origin, plaintext: text }); // CDP로 웹 앱 푸시 워커(/push/sw.js)에 넣고 뜬 알림 [{ title, body, data }]
// 그 밖의 무대 읽기(읽기만): fanRequest·demoSqlJson·kafkaTopicValues·deploymentLogs·managementMetrics·waitFor·stageDiagnostics
// 명령: node tools/local/e2e/notify-stage.mjs restore            // 덧씌우기를 되돌린다(무대 자체는 남긴다)
//
// 지키는 것
// - 데모 값 파일·demoNotifyEnv·데모 Secret은 고치지 않는다. 컨테이너 env(데모 Secret envFrom보다 앞선다)와 빈 폴더 볼륨만 더한다(ADR-0421 결정 2).
// - 데모 VAPID 키는 켤 때 node:crypto로 만들어 Secret notify-e2e에만 넣는다. 디스크·저장소·로그·명령 인자에 남기지 않는다(표준 입력으로 넘긴다, 결정 3).
// - 켜기 전 pod 명세를 ConfigMap notify-e2e-original에 남기고, 끄기는 그것으로 되돌린다. 지난 실행이 끊겨 남은 ConfigMap이 있으면 그것을 원래 명세로 쓴다.
import { execFileSync } from 'node:child_process';
import { createDecipheriv, createECDH, createHash, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, verify as verifySignature } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEMO_CONTRACT_FILE, httpsJson, readContract } from '../demo-auth.mjs';
import { DEMO_CLUSTER, DEMO_DATABASES, DEMO_IMAGES } from '../demo-objects.mjs';
import { DEFAULT_ROOT, ensureTool } from '../tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB_CHECKS = join(REPO, 'tools', 'web-checks');
const MAX_BUFFER = 256 * 1024 * 1024;

/** 덧씌우기 대상과 시험 객체 이름(계획 §12.4) */
export const NOTIFY_STAGE = Object.freeze({
  namespace: 'core',
  deployment: 'core-svc',
  /** 공용 차트(deploy/charts/peaket-service)의 서비스 컨테이너 이름 */
  container: 'app',
  volume: 'notify-e2e',
  dir: '/var/peaket/notify',
  secret: 'notify-e2e',
  original: 'notify-e2e-original',
});

/** 파일 대역이 쓰는 파일 이름(services/core-svc/src/modules/notify/adapters/file-*-transport.ts의 NOTIFY_*_FILE과 같다) */
export const NOTIFY_STAGE_FILES = Object.freeze({ mail: 'notification-mail.jsonl', push: 'notification-push.jsonl', sms: 'notification-sms.jsonl' });

/** core-svc가 읽는 데모 VAPID 키 이름(adapters/config.ts의 VAPID_*_ENV) */
export const VAPID_ENV = Object.freeze(['PEAKET_VAPID_PRIVATE_KEY', 'PEAKET_VAPID_PUBLIC_KEY', 'PEAKET_VAPID_SUBJECT']);
export const NOTIFY_STAGE_VAPID_SUBJECT = 'mailto:notify-e2e@peaket.example';

const LABELS = Object.freeze({ 'app.kubernetes.io/part-of': 'peaket-notify-e2e' });
const PLAYWRIGHT_MISSING = 'Playwright(@playwright/test)가 tools/web-checks에 없다. 무대 창 전에(Docker 밖) `pnpm --dir tools/web-checks install --frozen-lockfile`와 `pnpm --dir tools/web-checks exec playwright install chromium`을 한다';

export const notifyStageKubeconfig = () => process.env.PEAKET_KUBECONFIG || join(DEFAULT_ROOT, `kubeconfig-${process.env.PEAKET_DEMO_CLUSTER || DEMO_CLUSTER}`);

/** PEAKET_NOTIFY_STAGE_KEEP=1이면 파일 끝에서 덧씌우기를 끄지 않는다(세 파일을 한 창에서 이어 돌릴 때, 마지막에 restore 명령) */
export const keepNotifyStage = () => process.env.PEAKET_NOTIFY_STAGE_KEEP === '1';

const plain = (name, value) => ({ name, value });
const fromStageSecret = (name, key = name) => ({ name, valueFrom: { secretKeyRef: { name: NOTIFY_STAGE.secret, key } } });

/**
 * Solapi 흉내 서버 무대 값(F-06-9 계획 갈래 B-1·B-2, ADR-0421 결정 6). 흉내는 core 네임스페이스의 Deployment·Service이고
 * 이미지는 데모 core 이미지를 다시 쓴다(무대에 이미 실려 있다, imagePullPolicy Never: 새 이미지 받기 없음). 스크립트는 ConfigMap으로 붙인다.
 * 발신번호 1544-0000 [가정](notify §4.10.2)의 시험 값, 템플릿 ID는 흉내 전용, 허용 목록은 시연 S1 주문의 합성 예매자 번호 010-0000-0000이다.
 */
export const SOLAPI_SIM = Object.freeze({
  name: 'solapi-sim',
  namespace: NOTIFY_STAGE.namespace,
  container: 'sim',
  port: 8080,
  image: DEMO_IMAGES['core-svc'],
  scriptFile: 'solapi-sim.mjs',
  mode: 'fallback-sms',
  reportDelayMs: 3_000,
  senderNumber: '0215440000',
  ratePerSec: '5',
  templateId: 'SIMTPL1',
  templates: 'BOOKING_CONFIRMED:ko:v1=SIMTPL1',
  allowlist: '01000000000',
  /** core-svc 전송기가 보내는 곳(PEAKET_SOLAPI_BASE_URL은 local·ci·demo에서만 읽힌다) */
  sendUrl: 'http://solapi-sim.core.svc.cluster.local:8080/messages/v4/send-many/detail',
  /** 흉내가 결과 보고를 보내는 core-svc 공개 웹훅 입구(서비스 포트 8080, gw-partner를 거치지 않는다) */
  reportUrl: 'http://core-svc.core.svc.cluster.local:8080/v1/notify-webhooks/solapi',
});
const SOLAPI_SIM_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), SOLAPI_SIM.scriptFile);
/** core-svc와 흉내가 같은 값을 읽는 Secret notify-e2e의 키(실행마다 새로 만든다) */
const SOLAPI_SECRET_KEYS = Object.freeze(['PEAKET_SOLAPI_API_KEY', 'PEAKET_SOLAPI_API_SECRET', 'PEAKET_NOTIFY_SMS_WEBHOOK_SECRET', 'PEAKET_SOLAPI_ALIMTALK_PF_ID']);

/** 'solapi-sim' 모드가 Secret notify-e2e에 더하는 무작위 값(API 키·비밀, 웹훅 원래 비밀(흉내용)과 core용 SHA1 hex, 카카오 채널 ID) */
export function solapiSimSecretData() {
  // 원래 비밀은 흉내 서버만 읽고(Solapi처럼 SHA1로 키를 만든다), core에는 SHA1(원래 비밀) hex를 준다.
  // 비밀 넣는 절차(운영 런북)를 흉내 내는 무대 도구라 여기서 sha1을 계산한다(서비스 코드에는 SHA-1이 없다)
  const webhookOriginal = randomBytes(32).toString('base64url');
  return {
    PEAKET_SOLAPI_API_KEY: `NCSSIM${randomBytes(6).toString('hex').toUpperCase()}`,
    PEAKET_SOLAPI_API_SECRET: randomBytes(24).toString('hex'),
    PEAKET_NOTIFY_SMS_WEBHOOK_SECRET: createHash('sha1').update(webhookOriginal, 'utf8').digest('hex'),
    SOLAPI_SIM_WEBHOOK_SECRET: webhookOriginal,
    PEAKET_SOLAPI_ALIMTALK_PF_ID: `KA01PFSIM${randomBytes(6).toString('hex')}`,
  };
}

/**
 * 흉내 서버 객체(ConfigMap 스크립트·Deployment·Service). 비밀은 Secret notify-e2e 참조뿐이다.
 * 켤 때마다 파드 주석 값이 바뀌어 흉내 파드가 다시 떠 새 Secret 값을 읽는다(같은 명세면 apply가 파드를 다시 띄우지 않는다).
 * @param {{ script?: string, nonce?: string }} o
 */
export function solapiSimObjects(o = {}) {
  const labels = { 'app.kubernetes.io/name': SOLAPI_SIM.name, ...LABELS };
  const meta = (name) => ({ name, namespace: SOLAPI_SIM.namespace, labels: { ...labels } });
  return [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(`${SOLAPI_SIM.name}-script`), data: { [SOLAPI_SIM.scriptFile]: o.script ?? readFileSync(SOLAPI_SIM_SCRIPT, 'utf8') } },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: meta(SOLAPI_SIM.name),
      spec: {
        replicas: 1,
        selector: { matchLabels: { ...labels } },
        template: {
          metadata: { labels: { ...labels }, annotations: { 'peaket.dev/notify-e2e-apply': o.nonce ?? randomBytes(8).toString('hex') } },
          spec: {
            automountServiceAccountToken: false,
            containers: [
              {
                name: SOLAPI_SIM.container,
                image: SOLAPI_SIM.image,
                imagePullPolicy: 'Never',
                command: ['node', `/sim/${SOLAPI_SIM.scriptFile}`],
                env: [
                  plain('PORT', String(SOLAPI_SIM.port)),
                  plain('SOLAPI_SIM_MODE', SOLAPI_SIM.mode),
                  plain('SOLAPI_SIM_REPORT_DELAY_MS', String(SOLAPI_SIM.reportDelayMs)),
                  plain('SOLAPI_SIM_REPORT_URL', SOLAPI_SIM.reportUrl),
                  fromStageSecret('SOLAPI_SIM_API_KEY', 'PEAKET_SOLAPI_API_KEY'),
                  fromStageSecret('SOLAPI_SIM_API_SECRET', 'PEAKET_SOLAPI_API_SECRET'),
                  fromStageSecret('SOLAPI_SIM_WEBHOOK_SECRET'),
                ],
                ports: [{ containerPort: SOLAPI_SIM.port, name: 'http' }],
                readinessProbe: { httpGet: { path: '/__sim/health', port: SOLAPI_SIM.port }, periodSeconds: 2 },
                resources: { requests: { cpu: '20m', memory: '48Mi' }, limits: { memory: '128Mi' } },
                securityContext: { runAsNonRoot: true, runAsUser: 1000, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
                volumeMounts: [{ name: 'script', mountPath: '/sim', readOnly: true }],
              },
            ],
            volumes: [{ name: 'script', configMap: { name: `${SOLAPI_SIM.name}-script` } }],
          },
        },
      },
    },
    { apiVersion: 'v1', kind: 'Service', metadata: meta(SOLAPI_SIM.name), spec: { selector: { ...labels }, ports: [{ name: 'http', port: SOLAPI_SIM.port, targetPort: SOLAPI_SIM.port }] } },
  ];
}

/**
 * 문자 덧씌우기 모드. 모드마다 env()는 core-svc 컨테이너에 덮는 값, secretData()는 Secret notify-e2e에 더할 비밀(실행 때 만든다),
 * objects()는 무대에 함께 올렸다가 끌 때 지우는 객체(이름이 고정된 것만)다.
 * 'off'·'file'은 알림톡을 끈다(데모 Secret에 실제 알림톡 값이 있어도 이 시험 창에서는 나가지 않게).
 * 'solapi-sim'(F-06-9 갈래 B)은 실제 Solapi 전송기·결과 웹훅을 켜되 보내는 곳을 무대 안 흉내 서버로 돌리고, 무작위 키·비밀은 Secret 참조로만 넣는다.
 * 운영 밖 실제 제공자는 허용 목록이 필수라(ADR-0420 결정 1) S1 예매자 번호 하나를 넣는다.
 */
export const SMS_STAGE_MODES = {
  off: { env: () => [plain('PEAKET_NOTIFY_SMS_PROVIDER', 'off'), plain('PEAKET_NOTIFY_ALIMTALK_PROVIDER', 'off')] },
  file: { env: () => [plain('PEAKET_NOTIFY_SMS_PROVIDER', 'file'), plain('PEAKET_NOTIFY_SMS_DIR', NOTIFY_STAGE.dir), plain('PEAKET_NOTIFY_ALIMTALK_PROVIDER', 'off')] },
  'solapi-sim': {
    env: () => [
      plain('PEAKET_NOTIFY_SMS_PROVIDER', 'solapi'),
      plain('PEAKET_NOTIFY_ALIMTALK_PROVIDER', 'solapi'),
      plain('PEAKET_SOLAPI_SENDER_NUMBER', SOLAPI_SIM.senderNumber),
      plain('PEAKET_NOTIFY_SMS_RATE_PER_SEC', SOLAPI_SIM.ratePerSec),
      plain('PEAKET_NOTIFY_ALIMTALK_TEMPLATES', SOLAPI_SIM.templates),
      // 데모 Secret에 다른 템플릿 표가 있어도 흉내 템플릿만 쓰게 같은 값으로 덮는다(설정은 두 표를 합치고 뒤의 것이 이긴다)
      plain('PEAKET_SOLAPI_TEMPLATE_IDS', SOLAPI_SIM.templates),
      plain('PEAKET_SOLAPI_BASE_URL', SOLAPI_SIM.sendUrl),
      plain('PEAKET_NOTIFY_TEST_ALLOWLIST', SOLAPI_SIM.allowlist),
      ...SOLAPI_SECRET_KEYS.map((key) => fromStageSecret(key)),
    ],
    secretData: () => solapiSimSecretData(),
    objects: () => solapiSimObjects(),
  },
};

function smsMode(name) {
  const mode = SMS_STAGE_MODES[name];
  if (!mode) throw new Error(`알 수 없는 문자 덧씌우기 '${name}'(있는 것: ${Object.keys(SMS_STAGE_MODES).join('·')})`);
  return mode;
}

/** 모드와 상관없이 늘 덮는 값: 파일 메일·파일 푸시와 Secret 참조 VAPID(값은 명세에 드러나지 않는다) */
function baseEnv() {
  return [
    plain('PEAKET_NOTIFY_MAIL_PROVIDER', 'file'),
    plain('PEAKET_NOTIFY_MAIL_DIR', NOTIFY_STAGE.dir),
    plain('PEAKET_NOTIFY_PUSH_DIR', NOTIFY_STAGE.dir),
    ...VAPID_ENV.map((name) => ({ name, valueFrom: { secretKeyRef: { name: NOTIFY_STAGE.secret, key: name } } })),
  ];
}

/** 덧씌우기가 core-svc 컨테이너에 넣는 env 전체(모드 몫 포함) */
export function notifyStageEnv(o = {}) {
  return [...baseEnv(), ...smsMode(o.sms ?? 'off').env()];
}

/** 어느 모드든 덧씌우기가 다루는 env 이름 전체. 모드를 바꿔 다시 덮을 때 앞 모드의 값을 남기지 않는다 */
const managedEnvNames = () => new Set([...baseEnv(), ...Object.values(SMS_STAGE_MODES).flatMap((m) => m.env())].map((e) => e.name));

/**
 * 원래 pod 명세(Deployment spec.template)에 알림 덧씌우기를 더한 새 명세. 입력은 바꾸지 않는다.
 * 컨테이너 app의 env(같은 이름은 덮는다)·볼륨 붙일 자리와 빈 폴더 볼륨 notify-e2e만 더한다. 이미 덮은 명세에 다시 불러도 결과가 같다.
 */
export function withNotifyStage(template, o = {}) {
  const env = notifyStageEnv(o);
  const t = structuredClone(template);
  const containers = t?.spec?.containers;
  const app = Array.isArray(containers) ? containers.find((c) => c.name === NOTIFY_STAGE.container) : undefined;
  if (!app) throw new Error(`core-svc pod 명세에 컨테이너 ${NOTIFY_STAGE.container}가 없다`);
  const managed = managedEnvNames();
  app.env = [...(app.env ?? []).filter((e) => !managed.has(e.name)), ...env];
  app.volumeMounts = [...(app.volumeMounts ?? []).filter((m) => m.name !== NOTIFY_STAGE.volume), { name: NOTIFY_STAGE.volume, mountPath: NOTIFY_STAGE.dir }];
  t.spec.volumes = [...(t.spec.volumes ?? []).filter((v) => v.name !== NOTIFY_STAGE.volume), { name: NOTIFY_STAGE.volume, emptyDir: {} }];
  return t;
}

/** 명세에 덧씌우기 흔적(볼륨 notify-e2e나 Secret notify-e2e 참조)이 있는가 */
export function hasNotifyStage(template) {
  const volumes = template?.spec?.volumes ?? [];
  if (volumes.some((v) => v.name === NOTIFY_STAGE.volume)) return true;
  return (template?.spec?.containers ?? []).some((c) => (c.env ?? []).some((e) => e.valueFrom?.secretKeyRef?.name === NOTIFY_STAGE.secret));
}

/**
 * 되돌리기 차례 판단(시험 리뷰 RV-K1-07). 남긴 원래 명세(ConfigMap)가 있으면 지금 명세가 그것과 다를 때 'replace', 같으면 'clean'.
 * 원래 명세가 없는데 지금 명세에 덧씌우기 흔적이 있으면 'refuse'다: 시험 Secret을 지우면 새 파드가 없는 Secret을 참조해 멈추므로
 * 아무것도 지우지 않고 멈춘다(데모 차트로 core-svc를 다시 깔아 되돌린다). 흔적도 없으면 'clean'(남은 시험 객체만 지운다).
 * @returns {'replace'|'clean'|'refuse'}
 */
export function restoreStep(savedConfigMap, currentTemplate) {
  if (savedConfigMap) return sameJson(currentTemplate, originalTemplateOf(savedConfigMap)) ? 'clean' : 'replace';
  return hasNotifyStage(currentTemplate) ? 'refuse' : 'clean';
}
const REFUSE_RESTORE = `core-svc 명세에 알림 덧씌우기 흔적이 있는데 원래 명세(ConfigMap ${NOTIFY_STAGE.original})가 없다. 시험 Secret은 지우지 않았다. 데모 차트로 core-svc를 다시 깔아(helm upgrade) 되돌린 뒤 다시 돌린다`;

/** 켜기 전 명세를 남기는 ConfigMap. state는 'applying'(덮는 중) → 'ready'(새 파드가 떴다) */
export function originalConfigMap(template, o = {}) {
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: NOTIFY_STAGE.original, namespace: NOTIFY_STAGE.namespace, labels: { ...LABELS } },
    data: {
      'template.json': JSON.stringify(template),
      sms: String(o.sms ?? 'off'),
      state: o.state ?? 'applying',
      ...(o.vapid ? { vapidPublicKey: o.vapid.publicKey, vapidSubject: o.vapid.subject } : {}),
    },
  };
}

/** ConfigMap에 남긴 원래 명세 */
export function originalTemplateOf(configMap) {
  const raw = configMap?.data?.['template.json'];
  if (typeof raw !== 'string' || raw === '') throw new Error(`ConfigMap ${NOTIFY_STAGE.original}에 template.json이 없다`);
  return JSON.parse(raw);
}

/** 데모 VAPID 키쌍(P-256). 개인키는 PEM PKCS8, 공개키는 base64url 65바이트 비압축 점(core-svc vapidFromEnv가 받는 꼴) */
export function newVapidKeys(subject = NOTIFY_STAGE_VAPID_SUBJECT) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(String(jwk.x), 'base64url'), Buffer.from(String(jwk.y), 'base64url')]);
  return { privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey: point.toString('base64url'), subject };
}

/** 시험 Secret notify-e2e(데모 VAPID 키 셋과 모드가 더하는 비밀) */
export function notifyStageSecret(vapid, extra = {}) {
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    type: 'Opaque',
    metadata: { name: NOTIFY_STAGE.secret, namespace: NOTIFY_STAGE.namespace, labels: { ...LABELS } },
    stringData: { PEAKET_VAPID_PRIVATE_KEY: vapid.privateKey, PEAKET_VAPID_PUBLIC_KEY: vapid.publicKey, PEAKET_VAPID_SUBJECT: vapid.subject, ...extra },
  };
}

/** 키 순서와 상관없이 같은 JSON인가 */
function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export const sameJson = (a, b) => stableJson(a) === stableJson(b);

// ─── 무대 준비 확인 ──────────────────────────────────────────────────────────

function playwrightEntry() {
  try {
    return createRequire(join(WEB_CHECKS, 'package.json')).resolve('@playwright/test');
  } catch {
    return undefined;
  }
}

/**
 * 무대 없이 알 수 있는 준비물 확인. 빠진 것의 한국어 설명 목록(비면 준비됨).
 * 시험 파일은 before에서 이 목록이 비지 않으면 그 글로 멈춘다(건너뛰지 않는다).
 */
export function notifyStageMissing(o = {}) {
  const missing = [];
  const kubeconfig = notifyStageKubeconfig();
  if (!existsSync(kubeconfig)) missing.push(`데모 무대 kubeconfig가 없다(${kubeconfig.replaceAll('\\', '/')}). Docker 잠금 안에서 node tools/local/cluster.mjs demo-down → demo --skip-build → demo-seed --apply로 이 작업 폴더에 무대를 세운다(계획 §12.4)`);
  if (!existsSync(DEMO_CONTRACT_FILE)) missing.push(`데모 무대 접속 정보가 없다(${DEMO_CONTRACT_FILE.replaceAll('\\', '/')}). node tools/local/cluster.mjs demo가 쓴다`);
  else if (typeof readContract().caPem !== 'string' || readContract().caPem.trim() === '') missing.push('데모 무대 접속 정보에 게이트웨이 인증서(caPem)가 없다');
  if (o.browser && !playwrightEntry()) missing.push(PLAYWRIGHT_MISSING);
  return missing;
}

/** 준비물이 없으면 목록을 담은 오류로 멈춘다 */
export function assertNotifyStageReady(o = {}) {
  const missing = notifyStageMissing(o);
  if (missing.length > 0) throw new Error(`알림 kind 무대 준비가 안 됐다(무대 없이 돌리면 여기서 멈추는 것이 정상이다):\n- ${missing.join('\n- ')}`);
}

// ─── kubectl ────────────────────────────────────────────────────────────────

/** 데모 kubeconfig로 kubectl을 부른다. 비밀은 인자가 아니라 표준 입력(o.input)으로만 넘긴다 */
export async function kubectl(args, o = {}) {
  const k = await ensureTool('kubectl');
  try {
    return execFileSync(k, ['--kubeconfig', notifyStageKubeconfig(), ...args], {
      encoding: 'utf8',
      ...(o.input === undefined ? { stdio: ['ignore', 'pipe', 'pipe'] } : { input: o.input, stdio: ['pipe', 'pipe', 'pipe'] }),
      timeout: o.timeout ?? 300_000,
      maxBuffer: MAX_BUFFER,
    });
  } catch (e) {
    const err = new Error(`kubectl ${args.slice(0, 6).join(' ')} 실패: ${String(e.stderr ?? e.message ?? '').slice(-2000)}`);
    err.stderr = String(e.stderr ?? '');
    throw err;
  }
}

const getJson = async (args) => JSON.parse(await kubectl([...args, '-o', 'json']));
async function getOptional(args) {
  const text = await kubectl([...args, '--ignore-not-found', '-o', 'json']);
  return text.trim() === '' ? undefined : JSON.parse(text);
}
const ns = ['-n', NOTIFY_STAGE.namespace];

async function replaceTemplate(deploy, template) {
  const next = structuredClone(deploy);
  next.spec.template = template;
  delete next.status;
  await kubectl(['replace', '-f', '-'], { input: JSON.stringify(next) });
}

const rolloutStatus = () => kubectl([...ns, 'rollout', 'status', `deploy/${NOTIFY_STAGE.deployment}`, '--timeout=300s'], { timeout: 330_000 });

/**
 * rollout이 끝났는지가 아니라 옛 파드가 모두 사라졌는지(kind 1차 창 TO-K3). rollout status는 새 파드가 준비되면 끝나지만
 * 옛 파드는 preStop·종료 처리 동안 살아 같은 DB의 알림 작업을 덮기 전(또는 덮은) 전송기로 집는다.
 * 셀렉터의 파드가 하나 이상이고, 모두 지금 판(Deployment revision과 같은 판을 가진 자기 ReplicaSet)의 pod-template-hash이며,
 * 종료 중(deletionTimestamp)인 파드가 없을 때만 settled다.
 * @returns {{ settled: true, hash: string } | { settled: false, reason: string }}
 */
export function rolloutSettled(deployment, replicaSets, pods) {
  const revision = deployment?.metadata?.annotations?.['deployment.kubernetes.io/revision'];
  const uid = deployment?.metadata?.uid;
  const current = (replicaSets ?? []).find(
    (rs) => revision !== undefined && rs?.metadata?.annotations?.['deployment.kubernetes.io/revision'] === revision && (rs.metadata.ownerReferences ?? []).some((o) => o.uid === uid),
  );
  const hash = current?.metadata?.labels?.['pod-template-hash'];
  if (!hash) return { settled: false, reason: `지금 판(revision ${revision ?? '없음'})의 ReplicaSet을 찾지 못했다` };
  const list = pods ?? [];
  const names = (xs) => xs.map((p) => p.metadata?.name).join('·');
  const terminating = list.filter((p) => p?.metadata?.deletionTimestamp);
  if (terminating.length > 0) return { settled: false, reason: `종료 중인 파드가 있다: ${names(terminating)}` };
  const old = list.filter((p) => p?.metadata?.labels?.['pod-template-hash'] !== hash);
  if (old.length > 0) return { settled: false, reason: `옛 ReplicaSet 파드가 남았다: ${names(old)}` };
  if (list.length === 0) return { settled: false, reason: '셀렉터에 맞는 파드가 없다' };
  return { settled: true, hash };
}

/** 옛 파드가 끝날 때까지의 한도(preStop 5초 + 차트 terminationGracePeriodSeconds 30초에 여유, 90초 [가정]) */
export const ROLLOUT_SETTLE_MS = 90_000;

/** 셀렉터의 파드가 모두 새 ReplicaSet이고 종료 중인 파드가 없을 때까지 다시 묻는다(고정 대기 없음, 한도 있음) */
async function waitRolloutSettled() {
  let last = '아직 묻지 않았다';
  return waitFor(
    async () => {
      const deploy = await getJson([...ns, 'get', 'deployment', NOTIFY_STAGE.deployment]);
      const selector = Object.entries(deploy.spec.selector.matchLabels).map(([k, v]) => `${k}=${v}`).join(',');
      const replicaSets = (await getJson([...ns, 'get', 'replicasets', '-l', selector])).items;
      const pods = (await getJson([...ns, 'get', 'pods', '-l', selector])).items;
      const r = rolloutSettled(deploy, replicaSets, pods);
      if (!r.settled) last = r.reason;
      return r.settled ? r : undefined;
    },
    { what: '옛 core-svc 파드가 모두 끝남(새 ReplicaSet 파드만 남음, TO-K3)', timeoutMs: ROLLOUT_SETTLE_MS, everyMs: 2_000, diagnose: () => `마지막 상태: ${last}` },
  );
}

/** 덧씌운 명세로 떠 있는 core-svc 파드 이름(지워지는 중인 옛 파드는 고르지 않는다) */
async function stagePod() {
  const deploy = await getJson([...ns, 'get', 'deployment', NOTIFY_STAGE.deployment]);
  const selector = Object.entries(deploy.spec.selector.matchLabels).map(([k, v]) => `${k}=${v}`).join(',');
  const pods = (await getJson([...ns, 'get', 'pods', '-l', selector])).items.filter((p) => {
    if (p.metadata.deletionTimestamp || p.status?.phase !== 'Running') return false;
    if (!hasNotifyStage(p.spec ? { spec: p.spec } : undefined)) return false;
    return (p.status.containerStatuses ?? []).some((c) => c.name === NOTIFY_STAGE.container && c.ready);
  });
  pods.sort((a, b) => Date.parse(b.metadata.creationTimestamp) - Date.parse(a.metadata.creationTimestamp));
  if (pods.length === 0) throw new Error('알림 덧씌우기로 뜬 core-svc 파드가 없다(applyNotifyStage 뒤에 읽는다)');
  return pods[0].metadata.name;
}

/** 파드 안에서 node로 파일 대역 한 파일을 읽어 JSON 줄 배열로(포트 전달 없음, tools/local/README.md '이 PC로 잇는 법') */
const READ_LINES = "const fs=require('fs');let t='';try{t=fs.readFileSync(process.argv[1],'utf8')}catch(e){if(e.code!=='ENOENT')throw e}process.stdout.write(JSON.stringify(t.split(String.fromCharCode(10)).filter(Boolean).map(l=>JSON.parse(l))))";
async function stageLines(kind) {
  const pod = await stagePod();
  const text = await kubectl([...ns, 'exec', pod, '-c', NOTIFY_STAGE.container, '--', 'node', '-e', READ_LINES, `${NOTIFY_STAGE.dir}/${NOTIFY_STAGE_FILES[kind]}`]);
  const lines = JSON.parse(text);
  if (!Array.isArray(lines)) throw new Error(`${NOTIFY_STAGE_FILES[kind]}를 줄 배열로 읽지 못했다`);
  return lines;
}

// ─── 켜기·끄기 ──────────────────────────────────────────────────────────────

function handle(sms, vapid) {
  return {
    sms,
    vapid: { publicKey: vapid.publicKey, subject: vapid.subject },
    mailLines: () => stageLines('mail'),
    pushLines: () => stageLines('push'),
    smsLines: () => stageLines('sms'),
    restore: () => restoreNotifyStage(),
  };
}

/**
 * core-svc에 알림 덧씌우기를 켠다(계획 §12.4). 두 번 불러도 같다.
 * 같은 모드로 이미 켜져 있고 새 파드가 그 값으로 떠 있으면(state ready) 그대로 쓴다. 모드가 다르거나 켜다 끊겼으면
 * 새 데모 VAPID 키(와 모드 비밀)를 만들어 다시 덮고 core-svc를 한 번 다시 띄운다(1~2분 [추정]).
 * @param {{ sms?: 'off'|'file'|string }} o
 * @returns {Promise<{ sms: string, vapid: { publicKey: string, subject: string }, mailLines(): Promise<any[]>, pushLines(): Promise<any[]>, smsLines(): Promise<any[]>, restore(): Promise<{ restored: boolean }> }>}
 */
export async function applyNotifyStage(o = {}) {
  const sms = o.sms ?? 'off';
  const mode = smsMode(sms);
  assertNotifyStageReady();
  const deploy = await getJson([...ns, 'get', 'deployment', NOTIFY_STAGE.deployment]);
  const saved = await getOptional([...ns, 'get', 'configmap', NOTIFY_STAGE.original]);
  let original;
  if (saved) original = originalTemplateOf(saved);
  else if (restoreStep(undefined, deploy.spec.template) === 'refuse') throw new Error(REFUSE_RESTORE);
  else original = deploy.spec.template;
  const desired = withNotifyStage(original, { sms });

  if (saved?.data?.state === 'ready' && saved.data.sms === sms && sameJson(deploy.spec.template, desired) && saved.data.vapidPublicKey) {
    return handle(sms, { publicKey: saved.data.vapidPublicKey, subject: saved.data.vapidSubject ?? NOTIFY_STAGE_VAPID_SUBJECT });
  }

  const vapid = newVapidKeys();
  // 원래 명세를 덮기 전에 남긴다(끊기면 다음 실행·restore가 이것으로 되돌린다)
  await kubectl(['apply', '-f', '-'], { input: JSON.stringify(originalConfigMap(original, { sms, vapid, state: 'applying' })) });
  // Secret은 apply로 넣지 않는다: client-side apply는 last-applied 주석에 stringData(데모 VAPID 개인키)를 한 번 더 남긴다(시험 리뷰 RV-K1-09)
  await kubectl([...ns, 'delete', 'secret', NOTIFY_STAGE.secret, '--ignore-not-found']);
  await kubectl(['create', '-f', '-'], { input: JSON.stringify(notifyStageSecret(vapid, mode.secretData?.() ?? {})) });
  for (const obj of mode.objects?.() ?? []) await kubectl(['apply', '-f', '-'], { input: JSON.stringify(obj) });
  if (sameJson(deploy.spec.template, desired)) {
    // 명세는 같고 Secret만 새로 썼다. 떠 있는 파드는 옛 값을 쓰므로 다시 띄운다
    await kubectl([...ns, 'rollout', 'restart', `deploy/${NOTIFY_STAGE.deployment}`]);
  } else {
    await replaceTemplate(deploy, desired);
  }
  await rolloutStatus();
  // 덮기 전 명세의 옛 파드가 같은 작업을 다른 전송기로 집지 않게, 옛 파드가 다 끝난 뒤에 돌려준다(TO-K3)
  await waitRolloutSettled();
  await kubectl(['apply', '-f', '-'], { input: JSON.stringify(originalConfigMap(original, { sms, vapid, state: 'ready' })) });
  return handle(sms, vapid);
}

/**
 * 덧씌우기를 되돌린다: core-svc 명세를 켜기 전 것으로, 시험 Secret·ConfigMap·모드 객체를 지운다. 무대 자체는 남긴다. 두 번 불러도 같다.
 * 차례는 명세 되돌리기 → rollout → 모드 객체·Secret 지우기 → ConfigMap 맨 끝. 원래 명세 없이 흔적만 있으면 아무것도 지우지 않고 던진다(restoreStep)
 */
export async function restoreNotifyStage() {
  if (!existsSync(notifyStageKubeconfig())) throw new Error(`데모 무대 kubeconfig가 없다(${notifyStageKubeconfig()})`);
  const saved = await getOptional([...ns, 'get', 'configmap', NOTIFY_STAGE.original]);
  const deploy = await getJson([...ns, 'get', 'deployment', NOTIFY_STAGE.deployment]);
  const step = restoreStep(saved, deploy.spec.template);
  if (step === 'refuse') throw new Error(REFUSE_RESTORE);
  if (step === 'replace') {
    await replaceTemplate(deploy, originalTemplateOf(saved));
    await rolloutStatus();
    // 덧씌운 옛 파드가 끝난 뒤에 시험 Secret을 지운다(되돌린 뒤 다른 시험이 옛 파드의 파일 대역 발송을 보지 않게, TO-K3)
    await waitRolloutSettled();
  }
  for (const mode of Object.values(SMS_STAGE_MODES)) {
    for (const obj of mode.objects?.() ?? []) {
      await kubectl(['-n', obj.metadata.namespace ?? NOTIFY_STAGE.namespace, 'delete', String(obj.kind).toLowerCase(), obj.metadata.name, '--ignore-not-found']);
    }
  }
  await kubectl([...ns, 'delete', 'secret', NOTIFY_STAGE.secret, '--ignore-not-found']);
  if (saved) await kubectl([...ns, 'delete', 'configmap', NOTIFY_STAGE.original, '--ignore-not-found']);
  return { restored: Boolean(saved) };
}

// ─── 웹 푸시: 시험 구독·VAPID 확인·RFC 8291 풀기 ─────────────────────────────

const bytes = (v, what) => {
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v);
  // Node의 base64 풀기는 base64url 글자도 받는다(파일 대역 본문은 base64, 키는 base64url)
  if (typeof v === 'string') return Buffer.from(v, 'base64');
  throw new TypeError(`${what}는 Buffer 또는 base64(url) 글이어야 한다`);
};

/** 구독 주소의 SHA-256 base64url(core가 구독 키·파일 대역 endpointHash로 쓰는 값, notify §3.4) */
export const endpointHashOf = (endpoint) => createHash('sha256').update(endpoint, 'utf8').digest('base64url');

/**
 * 시험 구독 하나: P-256 키쌍과 16바이트 auth, 허용 목록 호스트(fcm.googleapis.com) 주소.
 * 브라우저 pushManager.subscribe()를 쓰지 않는다(kind에서 FCM 등록이 안 된다, 계획 §12.4 웹 푸시 확인 4).
 */
export function newPushSubscription() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const endpoint = `https://fcm.googleapis.com/fcm/send/notify-e2e-${randomBytes(12).toString('hex')}`;
  const publicKey = ecdh.getPublicKey().toString('base64url');
  const auth = randomBytes(16).toString('base64url');
  return { endpoint, keys: { p256dh: publicKey, auth }, privateKey: ecdh.getPrivateKey().toString('base64url'), publicKey, auth, endpointHash: endpointHashOf(endpoint) };
}

const hkdf = (ikm, salt, info, length) => Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.isBuffer(info) ? info : Buffer.from(info, 'latin1'), length));

/**
 * RFC 8291(aes128gcm) 웹 푸시 본문을 구독 개인키로 푼다. 머리(salt 16·rs 4·idlen 1·앱 서버 공개키 65) 뒤 레코드 하나만 다룬다.
 * 키가 짝이 아니거나 인증 태그·채움이 틀리면 던진다. 제품 암호화 코드(domain/push-crypto.ts)를 쓰지 않는다(같은 쪽이 만들고 푸는 시험이 되지 않게).
 * @param {Buffer|string} body @param {{ privateKey: Buffer|string, publicKey: Buffer|string, auth: Buffer|string }} keys
 */
export function decryptAes128gcm(body, keys) {
  const data = bytes(body, 'body');
  if (data.length < 21) throw new Error('aes128gcm 본문이 머리(21바이트)보다 짧다');
  const salt = data.subarray(0, 16);
  const rs = data.readUInt32BE(16);
  const idlen = data[20];
  if (idlen !== 65) throw new Error(`aes128gcm keyid 길이가 65가 아니다: ${idlen}`);
  const asPublic = data.subarray(21, 21 + idlen);
  if (asPublic.length !== 65 || asPublic[0] !== 4) throw new Error('aes128gcm keyid가 비압축 P-256 점이 아니다');
  const record = data.subarray(21 + idlen);
  if (rs < 18) throw new Error(`aes128gcm rs가 너무 작다: ${rs}`);
  if (record.length > rs) throw new Error('aes128gcm 레코드가 둘 이상이다(이 도우미는 한 레코드만 푼다)');
  if (record.length < 17) throw new Error('aes128gcm 레코드가 인증 태그보다 짧다');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(bytes(keys?.privateKey, 'privateKey'));
  const uaPublic = bytes(keys?.publicKey, 'publicKey');
  if (!ecdh.getPublicKey().equals(uaPublic)) throw new Error('구독 개인키와 공개키(p256dh)가 짝이 아니다');
  const ikm = hkdf(ecdh.computeSecret(asPublic), bytes(keys?.auth, 'auth'), Buffer.concat([Buffer.from('WebPush: info\0', 'latin1'), uaPublic, asPublic]), 32);
  const cek = hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  let padded;
  try {
    padded = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
  } catch {
    throw new Error('aes128gcm 인증 태그가 맞지 않다(구독 키·auth·본문 가운데 하나가 다르다)');
  }
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  if (end < 0 || padded[end] !== 2) throw new Error('aes128gcm 마지막 레코드 구분자(0x02)가 없다');
  return padded.subarray(0, end).toString('utf8');
}

/**
 * RFC 8292 VAPID 머리(`vapid t=<JWT>, k=<공개키>`)를 확인한다. 틀리면 던지고 맞으면 { header, payload }.
 * k는 시험이 만든 공개키와 같아야 하고, JWT는 ES256 서명·aud(푸시 서비스 출처)·sub(덧씌우기 값)·exp(지금 뒤, 12시간 안, notify N-T21)를 본다.
 * @param {string} authorization @param {{ publicKey: string, audience: string, subject: string, nowMs?: number, maxLifetimeSec?: number }} o
 */
export function verifyVapid(authorization, o) {
  const m = /^vapid\s+(.+)$/i.exec(String(authorization ?? '').trim());
  if (!m) throw new Error('Authorization 머리가 vapid 방식이 아니다');
  const params = {};
  for (const part of m[1].split(',')) {
    const at = part.indexOf('=');
    if (at > 0) params[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
  }
  if (!params.t || !params.k) throw new Error('vapid 머리에 t(JWT)·k(공개키)가 없다');
  if (params.k !== o.publicKey) throw new Error('vapid k(공개키)가 시험이 만든 데모 키와 다르다');
  const parts = params.t.split('.');
  if (parts.length !== 3) throw new Error('vapid t가 JWT(세 마디)가 아니다');
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('vapid JWT 머리·본문을 JSON으로 읽지 못했다');
  }
  if (header?.alg !== 'ES256') throw new Error(`vapid JWT alg가 ES256이 아니다: ${header?.alg}`);
  if (payload?.aud !== o.audience) throw new Error(`vapid JWT aud가 ${o.audience}가 아니다: ${payload?.aud}`);
  if (payload?.sub !== o.subject) throw new Error(`vapid JWT sub가 ${o.subject}가 아니다: ${payload?.sub}`);
  const now = Math.floor((o.nowMs ?? Date.now()) / 1000);
  const maxLifetime = o.maxLifetimeSec ?? 12 * 60 * 60;
  if (!Number.isInteger(payload?.exp)) throw new Error('vapid JWT exp가 정수 초가 아니다');
  if (payload.exp <= now) throw new Error('vapid JWT exp가 이미 지났다');
  if (payload.exp > now + maxLifetime) throw new Error(`vapid JWT exp가 지금부터 ${maxLifetime}초(12시간)보다 멀다`);
  const point = Buffer.from(o.publicKey, 'base64url');
  if (point.length !== 65 || point[0] !== 4) throw new Error('vapid 공개키가 비압축 P-256 점이 아니다');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33, 65).toString('base64url') }, format: 'jwk' });
  const sig = Buffer.from(parts[2], 'base64url');
  if (sig.length !== 64) throw new Error('vapid JWT 서명이 ES256(r‖s 64바이트)이 아니다');
  if (!verifySignature('sha256', Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, sig)) throw new Error('vapid JWT 서명이 공개키로 확인되지 않는다');
  return { header, payload };
}

// ─── 브라우저: CDP로 웹 앱 푸시 워커에 넣기 ──────────────────────────────────

async function loadChromium() {
  const entry = playwrightEntry();
  if (!entry) throw new Error(PLAYWRIGHT_MISSING);
  const mod = await import(pathToFileURL(entry).href);
  const chromium = mod.chromium ?? mod.default?.chromium;
  if (!chromium) throw new Error('@playwright/test에서 chromium을 찾지 못했다');
  return chromium;
}

/**
 * Chromium을 무대 출처로 띄워 알림 권한을 주고 웹 앱 푸시 워커(/push/sw.js, 범위 /push/, ADR-0363 결정 7)를 등록한 뒤,
 * CDP ServiceWorker.deliverPushMessage로 푼 본문을 넣고 그 등록의 getNotifications() 결과를 돌려준다(ADR-0421 결정 5).
 * 브라우저가 푸시 서비스에서 받는 구간만 흉내이고, 워커의 표시는 진짜다. 기다림은 조건을 다시 묻는 것뿐이다(한도 있음).
 * @param {{ origin: string, plaintext: string, timeoutMs?: number }} o
 * @returns {Promise<{ title: string, body: string, data: unknown }[]>}
 */
export async function deliverToChromium(o) {
  const chromium = await loadChromium();
  const origin = new URL(o.origin).origin;
  const timeoutMs = o.timeoutMs ?? 30_000;
  const domain = new URL(origin).hostname.split('.').slice(1).join('.');
  // 무대 이름(*.peaket.example)을 이 PC 게이트웨이로 보내고, 무대의 자체 서명 인증서에서도 워커를 등록할 수 있게 한다(계획 위험 R3)
  const browser = await chromium.launch({ channel: 'chromium', args: [`--host-resolver-rules=MAP *.${domain} 127.0.0.1`, '--ignore-certificate-errors'] });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    await context.grantPermissions(['notifications'], { origin });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const registrations = new Map();
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      for (const r of e.registrations ?? []) registrations.set(r.registrationId, r);
    });
    await cdp.send('ServiceWorker.enable');
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    const state = await page.evaluate(async (limitMs) => {
      const reg = await navigator.serviceWorker.register('/push/sw.js', { scope: '/push/' });
      const worker = reg.installing ?? reg.waiting ?? reg.active;
      if (!worker) return 'none';
      if (worker.state === 'activated') return 'activated';
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(`timeout:${worker.state}`), limitMs);
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated' || worker.state === 'redundant') {
            clearTimeout(timer);
            resolve(worker.state);
          }
        });
      });
    }, timeoutMs);
    if (state !== 'activated') throw new Error(`웹 앱 푸시 워커(/push/sw.js)가 활성화되지 않았다: ${String(state)}`);
    const scopeURL = new URL('/push/', origin).href;
    const reg = await waitFor(() => [...registrations.values()].find((r) => r.scopeURL === scopeURL && !r.isDeleted), { what: `CDP가 본 푸시 워커 등록(${scopeURL})`, timeoutMs, everyMs: 200 });
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: reg.registrationId, data: o.plaintext });
    const shown = await waitFor(
      async () => {
        const list = await page.evaluate(async () => {
          const r = await navigator.serviceWorker.getRegistration('/push/');
          const all = r ? await r.getNotifications() : [];
          return all.map((n) => ({ title: n.title, body: n.body, data: n.data ?? null }));
        });
        return Array.isArray(list) && list.length > 0 ? list : undefined;
      },
      { what: '푸시 워커가 띄운 알림', timeoutMs, everyMs: 200 },
    );
    return shown.map((n) => {
      if (typeof n?.title !== 'string' || typeof n?.body !== 'string') throw new Error('getNotifications() 값의 모양이 알림이 아니다');
      return { title: n.title, body: n.body, data: n.data };
    });
  } finally {
    await browser.close();
  }
}

// ─── 무대 읽기·요청(읽기만, 시험 계정 요청만) ────────────────────────────────

/**
 * 조건이 참 값을 줄 때까지 다시 묻는다(고정 대기가 아니다, 한도 있음). 한도를 넘으면 what과 diagnose()를 담아 던진다.
 * @template T @param {() => Promise<T|undefined|null|false>|T|undefined|null|false} probe
 * @param {{ what: string, timeoutMs?: number, everyMs?: number, diagnose?: () => Promise<string>|string }} o
 * @returns {Promise<T>}
 */
export async function waitFor(probe, o) {
  const deadline = Date.now() + (o.timeoutMs ?? 300_000);
  let last;
  for (;;) {
    try {
      const v = await probe();
      if (v !== undefined && v !== null && v !== false) return v;
      last = undefined;
    } catch (e) {
      last = e;
    }
    if (Date.now() >= deadline) {
      const extra = o.diagnose ? await Promise.resolve(o.diagnose()).catch((e) => `진단 실패: ${e?.message ?? e}`) : '';
      throw new Error(`${o.what}을(를) ${Math.round((o.timeoutMs ?? 300_000) / 1000)}초 안에 보지 못했다${last ? `(마지막 오류: ${last.message})` : ''}${extra ? `\n${extra}` : ''}`);
    }
    await new Promise((r) => setTimeout(r, o.everyMs ?? 2_000));
  }
}

/** 팬 액세스 토큰으로 gw-fan(api 호스트)에 요청한다. 브라우저와 같은 출처 머리를 보낸다 */
export function fanRequest(o) {
  const c = readContract();
  const hostKey = o.host ?? 'api';
  return httpsJson({
    host: c.hosts[hostKey],
    port: c.ports[hostKey],
    method: o.method,
    path: o.path,
    ...(o.body === undefined ? {} : { body: o.body }),
    headers: { cookie: `__Secure-peaket_at=${o.accessToken}`, origin: c.origins?.www ?? 'https://www.peaket.example:18441', 'sec-fetch-site': 'same-origin', ...(o.headers ?? {}) },
  });
}

/** 시험 구독을 실제 등록 API(gw-fan POST /v1/push-subscriptions)로 넣는다. 200·201이 아니면 던진다(422면 무대 DNS 위험 R2를 적는다) */
export async function registerPushSubscription(accessToken, sub) {
  const r = await fanRequest({ accessToken, method: 'POST', path: '/v1/push-subscriptions', body: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, expirationTime: null } });
  if (r.status === 200 || r.status === 201) return r;
  const hint = r.status === 422 ? ' — 무대에서 fcm.googleapis.com 이름 해석이 안 되면 제품이 맞게 거절한 것이다(계획 위험 R2, 이 PC가 인터넷에 닿아야 한다)' : '';
  throw new Error(`웹 푸시 구독 등록 → ${r.status}${hint} ${String(r.text ?? '').slice(0, 400)}`);
}

/** 데모 PostgreSQL에서 읽기 쿼리 하나를 JSON 배열로(데모 DB 이름은 DEMO_DATABASES, 예 core) */
export async function demoSqlJson(database, sql) {
  const db = DEMO_DATABASES[database] ?? database;
  const text = await kubectl(['-n', 'purchase', 'exec', 'deploy/demo-postgres', '--', 'psql', '-U', 'postgres', '-d', db, '-At', '-v', 'ON_ERROR_STOP=1', '-c', `select coalesce(json_agg(t), '[]'::json) from (${sql}) t`]);
  return JSON.parse(text.trim() || '[]');
}

/** 무대 Kafka 토픽 값 전체(처음부터, 15초 동안 새 값이 없으면 끝). 값 글 배열 */
export async function kafkaTopicValues(topic) {
  const k = await ensureTool('kubectl');
  try {
    const out = execFileSync(k, ['--kubeconfig', notifyStageKubeconfig(), '-n', 'kafka', 'exec', 'peaket-dual-0', '-c', 'kafka', '--', 'env', 'KAFKA_HEAP_OPTS=-Xms32m -Xmx96m', 'bin/kafka-console-consumer.sh', '--bootstrap-server', 'localhost:9092', '--topic', topic, '--from-beginning', '--timeout-ms', '15000'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, maxBuffer: MAX_BUFFER });
    return out.split(/\r?\n/).filter((l) => l.trim() !== '');
  } catch (e) {
    // 시간 한도로 끝나면 0이 아닌 코드로 끝나는 판이 있다. 처리한 수를 적었으면 받은 값을 그대로 쓴다
    if (/Processed a total of \d+ messages/.test(String(e.stderr ?? ''))) return String(e.stdout ?? '').split(/\r?\n/).filter((l) => l.trim() !== '');
    throw new Error(`Kafka ${topic} 읽기 실패: ${String(e.stderr ?? e.message).slice(-1000)}`);
  }
}

/** 워크로드 로그(그 시각 뒤). 컨테이너 이름은 차트의 app(서비스)·relay(Outbox 릴레이) */
export const deploymentLogs = (o) => kubectl(['-n', o.namespace, 'logs', `deploy/${o.deployment}`, '-c', o.container, `--since-time=${new Date(o.sinceMs).toISOString()}`]);

/** 워크로드 관리 포트의 /metrics 글(파드 안 node fetch, 포트 전달 없음) */
export const managementMetrics = (o) =>
  kubectl(['-n', o.namespace, 'exec', `deploy/${o.deployment}`, '-c', o.container ?? 'app', '--', 'node', '-e', `fetch('http://127.0.0.1:${o.port ?? 9464}/metrics').then(r=>r.text()).then(t=>process.stdout.write(t))`]);

/** 기다림이 한도를 넘었을 때 실패 글에 싣는 무대 상태(계획 §12.8): identity 릴레이·데모 토픽·core 파드 */
export async function stageDiagnostics() {
  const lines = [];
  const relay = await getOptional(['-n', 'core', 'get', 'deployment', 'identity-svc-outbox-relay']).catch((e) => ({ error: e.message }));
  lines.push(`identity Outbox 릴레이: ${relay === undefined ? '없음(데모 값 outboxRelay.enabled, 계획 §12.3 ①)' : relay.error ? relay.error : `준비 ${relay.status?.readyReplicas ?? 0}/${relay.spec?.replicas ?? 0}`}`);
  const topics = await kubectl(['-n', 'kafka', 'exec', 'peaket-dual-0', '-c', 'kafka', '--', 'env', 'KAFKA_HEAP_OPTS=-Xms32m -Xmx96m', 'bin/kafka-topics.sh', '--bootstrap-server', 'localhost:9092', '--list']).catch((e) => e.message);
  const list = String(topics).split(/\r?\n/).filter((t) => t.startsWith('identity.'));
  lines.push(`Kafka identity 토픽: ${list.join('·') || '없음'}(필요: identity.login-methods-changed·identity.accounts-merged, 계획 §12.3 ②)`);
  const pod = await stagePod().catch((e) => `없음(${e.message})`);
  lines.push(`덧씌운 core-svc 파드: ${pod}`);
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , cmd] = process.argv;
  if (cmd !== 'restore') {
    console.error('쓰는 법: node tools/local/e2e/notify-stage.mjs restore');
    process.exit(2);
  }
  const r = await restoreNotifyStage();
  console.log(r.restored ? '알림 덧씌우기를 되돌렸다(core-svc 명세·시험 Secret·ConfigMap)' : '켜진 알림 덧씌우기가 없다(시험 Secret만 지웠다)');
}
