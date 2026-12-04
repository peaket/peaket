// 알림 kind 무대 공용 도우미(tools/local/e2e/notify-stage.mjs)의 무대 없이 도는 자기 확인(F-06-1 계획 §12.9).
// - N-T21 ⑤: 푸시 봉투 풀기는 RFC 8291 부록 A 예시를 평문 그대로 푼다(제품 암호화 코드 domain/push-crypto.ts를 쓰지 않는다)
// - N-T21 ⑥: VAPID 확인은 aud·exp·sub·서명·k가 틀린 머리를 거절한다(정본 notify N-T21 'JWT는 ES256·12시간', RFC 8292)
// - N-T19 ⑪: 알림 덧씌우기 명세는 core-svc에 파일 대역 값·Secret 참조 VAPID·빈 폴더만 더하고 되돌리기는 원래 명세와 같다(계획 §12.4, ADR-0421 결정 2·3)
// - N-T19 ⑪-2: 켜기·끄기는 옛 ReplicaSet 파드가 모두 끝난 뒤에만 끝난다(kind 1차 창 TO-K3: 옛 파드가 같은 작업을 다른 전송기로 집었다)
// 실행(저장소 뿌리): node --test tools/local/notify-stage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCipheriv, createECDH, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import {
  NOTIFY_STAGE,
  decryptAes128gcm,
  hasNotifyStage,
  newPushSubscription,
  newVapidKeys,
  notifyStageSecret,
  originalConfigMap,
  originalTemplateOf,
  restoreStep,
  rolloutSettled,
  verifyVapid,
  withNotifyStage,
} from './e2e/notify-stage.mjs';

// RFC 8291 부록 A(Intermediate Values for Encryption)의 공개 예시 값. 본문은 머리(salt‖rs 4096‖idlen 65‖as_public) 뒤 암호문이다
const RFC8291_A = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

function rfcBody() {
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([Buffer.from(RFC8291_A.salt, 'base64url'), rs, Buffer.from([65]), Buffer.from(RFC8291_A.asPublic, 'base64url'), Buffer.from(RFC8291_A.ciphertext, 'base64url')]);
}

test('N-T21 ⑤ 푸시 봉투 풀기 도우미는 RFC 8291 부록 A 예시를 평문 그대로 푼다', () => {
  const body = rfcBody();
  const keys = { privateKey: RFC8291_A.uaPrivate, publicKey: RFC8291_A.uaPublic, auth: RFC8291_A.authSecret };
  // 파일 대역 줄은 본문을 base64 글로 남긴다. Buffer와 글 둘 다 같은 평문이다
  assert.equal(decryptAes128gcm(body, keys), RFC8291_A.plaintext);
  assert.equal(decryptAes128gcm(body.toString('base64'), keys), RFC8291_A.plaintext);
  // auth가 다르면 인증 태그가 맞지 않는다(조용히 깨진 평문을 주지 않는다)
  assert.throws(() => decryptAes128gcm(body, { ...keys, auth: randomBytes(16) }), /인증 태그/);
  // 개인키와 공개키가 짝이 아니면 풀지 않는다
  const other = createECDH('prime256v1');
  other.generateKeys();
  assert.throws(() => decryptAes128gcm(body, { ...keys, publicKey: other.getPublicKey() }), /짝/);
  // 암호문 한 바이트가 바뀌어도 거절한다
  const tampered = Buffer.from(body);
  tampered[tampered.length - 20] ^= 0x01;
  assert.throws(() => decryptAes128gcm(tampered, keys), /인증 태그/);

  // 시험 구독은 허용 목록 호스트 주소·65바이트 p256dh(개인키의 짝)·16바이트 auth·주소 SHA-256 해시를 준다
  const sub = newPushSubscription();
  assert.equal(new URL(sub.endpoint).origin, 'https://fcm.googleapis.com');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(sub.privateKey, 'base64url'));
  assert.equal(ecdh.getPublicKey().toString('base64url'), sub.keys.p256dh);
  assert.equal(sub.publicKey, sub.keys.p256dh);
  assert.equal(Buffer.from(sub.keys.auth, 'base64url').length, 16);
  assert.equal(sub.auth, sub.keys.auth);
  assert.equal(sub.endpointHash, createHash('sha256').update(sub.endpoint, 'utf8').digest('base64url'));
  assert.notEqual(newPushSubscription().endpoint, sub.endpoint);

  // 시험 쪽 암호기(아래, 도우미와 따로 쓴다)로 그 구독에 보낸 본문도 푼다. 마지막 레코드 구분자가 0x02가 아니면 거절한다
  const text = JSON.stringify({ v: 1, kind: 'LOGIN_METHOD_LINKED', title: '로그인 수단 알림', body: '시험 본문' });
  assert.equal(decryptAes128gcm(encryptForTest(text, sub), sub), text);
  assert.throws(() => decryptAes128gcm(encryptForTest(text, sub, 1), sub), /구분자/);
});

/** RFC 8291 §3 앱 서버 쪽 암호화(레코드 하나, 채움 없음). delimiter 2는 마지막 레코드, 1은 중간 레코드다 */
function encryptForTest(plaintext, sub, delimiter = 2) {
  const as = createECDH('prime256v1');
  as.generateKeys();
  const ua = Buffer.from(sub.keys.p256dh, 'base64url');
  const salt = randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'latin1'), ua, as.getPublicKey()]);
  const ikm = Buffer.from(hkdfSync('sha256', as.computeSecret(ua), Buffer.from(sub.keys.auth, 'base64url'), keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'latin1'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'latin1'), 12));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([delimiter])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([65]), as.getPublicKey(), sealed]);
}

/** 시험 쪽 VAPID 키쌍과 서명기(도우미와 따로 만든다) */
function vapidPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
  return { privateKey, publicKey: point };
}
const b64json = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');
function vapidHeader(pair, payload, o = {}) {
  const head = b64json(o.header ?? { typ: 'JWT', alg: 'ES256' });
  const body = b64json(payload);
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: o.signer ?? pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${head}.${body}.${sig}, k=${o.k ?? pair.publicKey}`;
}

test('N-T21 ⑥ VAPID 확인 도우미는 aud·exp·sub·서명이 틀린 토큰을 거절한다', () => {
  const pair = vapidPair();
  const nowMs = Date.parse('2026-12-04T01:00:00.000Z');
  const now = Math.floor(nowMs / 1000);
  const audience = 'https://fcm.googleapis.com';
  const subject = 'mailto:notify-e2e@peaket.example';
  const opts = { publicKey: pair.publicKey, audience, subject, nowMs };
  const good = { aud: audience, exp: now + 12 * 60 * 60, sub: subject };

  // 맞는 머리: 12시간 끝 그대로는 받는다
  assert.deepEqual(verifyVapid(vapidHeader(pair, good), opts).payload, good);
  assert.equal(verifyVapid(vapidHeader(pair, { ...good, exp: now + 60 }), opts).payload.exp, now + 60);

  assert.throws(() => verifyVapid(vapidHeader(pair, { ...good, aud: 'https://updates.push.services.mozilla.com' }), opts), /aud/);
  assert.throws(() => verifyVapid(vapidHeader(pair, { ...good, sub: 'mailto:other@peaket.example' }), opts), /sub/);
  // 12시간보다 1초 먼 exp, 이미 지난 exp, 지금과 같은 exp, 숫자가 아닌 exp
  assert.throws(() => verifyVapid(vapidHeader(pair, { ...good, exp: now + 12 * 60 * 60 + 1 }), opts), /exp/);
  assert.throws(() => verifyVapid(vapidHeader(pair, { ...good, exp: now - 1 }), opts), /exp/);
  assert.throws(() => verifyVapid(vapidHeader(pair, { ...good, exp: now }), opts), /exp/);
  assert.throws(() => verifyVapid(vapidHeader(pair, { ...good, exp: String(now + 60) }), opts), /exp/);
  // 다른 키로 서명했는데 k는 시험 키를 단 머리
  assert.throws(() => verifyVapid(vapidHeader(pair, good, { signer: vapidPair().privateKey }), opts), /서명/);
  // k가 시험이 만든 키와 다르다(다른 키로 서명하고 그 키를 단 머리)
  const stranger = vapidPair();
  assert.throws(() => verifyVapid(vapidHeader(stranger, good), opts), /k/);
  // ES256이 아닌 alg, vapid 방식이 아닌 머리, k가 없는 머리
  assert.throws(() => verifyVapid(vapidHeader(pair, good, { header: { typ: 'JWT', alg: 'HS256' } }), opts), /alg/);
  assert.throws(() => verifyVapid(vapidHeader(pair, good).replace(/^vapid/, 'WebPush'), opts), /vapid/);
  assert.throws(() => verifyVapid(vapidHeader(pair, good).replace(/, k=.*$/, ''), opts), /k/);
});

/** 공용 차트가 그리는 core-svc pod 명세의 대표 꼴(컨테이너 app, 데모 Secret envFrom, 이미 있는 빈 폴더) */
function coreTemplate() {
  return {
    metadata: { labels: { 'app.kubernetes.io/name': 'core-svc' }, annotations: { 'peaket.dev/sample': '1' } },
    spec: {
      automountServiceAccountToken: false,
      containers: [
        {
          name: 'app',
          image: 'peaket/core-svc:demo',
          env: [
            { name: 'PEAKET_POD', valueFrom: { fieldRef: { fieldPath: 'metadata.name' } } },
            { name: 'PEAKET_ENV', value: 'local' },
            // 원래 명세에 같은 이름이 있어도 덧씌우기가 덮고, 되돌리면 원래 값이 돌아온다
            { name: 'PEAKET_NOTIFY_MAIL_PROVIDER', value: 'ses' },
          ],
          envFrom: [{ secretRef: { name: 'demo-core' } }],
          volumeMounts: [{ name: 'images', mountPath: '/var/peaket/images' }],
        },
      ],
      volumes: [{ name: 'images', emptyDir: {} }],
    },
  };
}

const appOf = (t) => t.spec.containers.find((c) => c.name === 'app');
const byName = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name));
/** 덧씌우기가 손대도 되는 세 칸(app env·app 볼륨 자리·볼륨)을 뺀 나머지 */
function outsideOverlay(t) {
  const c = structuredClone(t);
  const app = appOf(c);
  delete app.env;
  delete app.volumeMounts;
  delete c.spec.volumes;
  return c;
}
const secretRef = (key) => ({ name: key, valueFrom: { secretKeyRef: { name: 'notify-e2e', key } } });

test('N-T19 ⑪ 알림 덧씌우기 명세는 core-svc에 파일 대역 값·Secret 참조 VAPID·emptyDir만 더하고 되돌리기는 원래 명세와 같다', () => {
  const original = coreTemplate();
  const on = withNotifyStage(original, { sms: 'file' });
  assert.deepEqual(original, coreTemplate(), '입력 명세를 바꿨다');

  // 덧씌운 env: 파일 메일·파일 푸시·파일 문자(같은 빈 폴더), Secret 참조 VAPID 셋, 알림톡 끔. 원래 env는 같은 이름만 덮인다
  const DIR = '/var/peaket/notify';
  assert.deepEqual(
    byName(appOf(on).env),
    byName([
      { name: 'PEAKET_POD', valueFrom: { fieldRef: { fieldPath: 'metadata.name' } } },
      { name: 'PEAKET_ENV', value: 'local' },
      { name: 'PEAKET_NOTIFY_MAIL_PROVIDER', value: 'file' },
      { name: 'PEAKET_NOTIFY_MAIL_DIR', value: DIR },
      { name: 'PEAKET_NOTIFY_PUSH_DIR', value: DIR },
      secretRef('PEAKET_VAPID_PRIVATE_KEY'),
      secretRef('PEAKET_VAPID_PUBLIC_KEY'),
      secretRef('PEAKET_VAPID_SUBJECT'),
      { name: 'PEAKET_NOTIFY_SMS_PROVIDER', value: 'file' },
      { name: 'PEAKET_NOTIFY_SMS_DIR', value: DIR },
      { name: 'PEAKET_NOTIFY_ALIMTALK_PROVIDER', value: 'off' },
    ]),
  );
  assert.deepEqual(appOf(on).volumeMounts, [...appOf(original).volumeMounts, { name: 'notify-e2e', mountPath: DIR }]);
  assert.deepEqual(on.spec.volumes, [...original.spec.volumes, { name: 'notify-e2e', emptyDir: {} }]);
  // 그 밖(이미지·envFrom 데모 Secret·주석·서비스 계정 토큰 등)은 그대로다
  assert.deepEqual(outsideOverlay(on), outsideOverlay(original));
  assert.deepEqual(appOf(on).envFrom, [{ secretRef: { name: 'demo-core' } }]);
  // 키 값은 명세에 없다: VAPID는 Secret 참조뿐이고 PEM·값 칸이 없다
  assert.doesNotMatch(JSON.stringify(on), /BEGIN|PRIVATE KEY/);
  for (const e of appOf(on).env.filter((x) => x.name.startsWith('PEAKET_VAPID_'))) assert.equal(e.value, undefined, `${e.name}에 값이 들어갔다`);
  assert.equal(hasNotifyStage(on), true);
  assert.equal(hasNotifyStage(original), false);

  // 두 번 켜도 같고, 모드를 바꿔 덮으면 앞 모드의 값이 남지 않는다
  assert.deepEqual(withNotifyStage(on, { sms: 'file' }), on);
  const off = withNotifyStage(original, { sms: 'off' });
  assert.deepEqual(withNotifyStage(on, { sms: 'off' }), off);
  assert.equal(appOf(off).env.some((e) => e.name === 'PEAKET_NOTIFY_SMS_DIR'), false, 'off 모드에 문자 파일 폴더가 남았다');
  assert.deepEqual(appOf(off).env.find((e) => e.name === 'PEAKET_NOTIFY_SMS_PROVIDER'), { name: 'PEAKET_NOTIFY_SMS_PROVIDER', value: 'off' });
  assert.throws(() => withNotifyStage(original, { sms: 'nope' }), /nope/);
  assert.throws(() => withNotifyStage({ spec: { containers: [{ name: 'other' }] } }, { sms: 'file' }), /app/);

  // 되돌리기: 켜기 전 명세를 남긴 ConfigMap에서 꺼낸 명세는 원래 명세와 같다(같은 이름 env의 원래 값 ses도 돌아온다)
  const cm = originalConfigMap(original, { sms: 'file', vapid: { publicKey: 'pub', subject: 'mailto:x@peaket.example' } });
  assert.equal(cm.kind, 'ConfigMap');
  assert.deepEqual([cm.metadata.namespace, cm.metadata.name], [NOTIFY_STAGE.namespace, 'notify-e2e-original']);
  assert.deepEqual(originalTemplateOf(cm), original);
  assert.deepEqual(originalTemplateOf(JSON.parse(JSON.stringify(cm))), original);
  assert.equal(cm.data.state, 'applying');
  assert.throws(() => originalTemplateOf({ data: {} }), /template\.json/);
  // 되돌리기 차례(시험 리뷰 RV-K1-07): 원래 명세가 있으면 다를 때만 바꾸고, 원래 명세 없이 흔적만 남았으면 아무것도 지우지 않고 멈춘다
  assert.equal(restoreStep(cm, on), 'replace');
  assert.equal(restoreStep(cm, original), 'clean');
  assert.equal(restoreStep(undefined, on), 'refuse');
  assert.equal(restoreStep(undefined, withNotifyStage(original, { sms: 'off' })), 'refuse');
  assert.equal(restoreStep(undefined, original), 'clean');

  // 시험 Secret: VAPID 세 값만, 공개키는 개인키의 짝(core-svc vapidFromEnv가 견주는 것과 같다)
  const vapid = newVapidKeys();
  const secret = notifyStageSecret(vapid);
  assert.deepEqual([secret.kind, secret.metadata.namespace, secret.metadata.name], ['Secret', 'core', 'notify-e2e']);
  assert.deepEqual(Object.keys(secret.stringData).sort(), ['PEAKET_VAPID_PRIVATE_KEY', 'PEAKET_VAPID_PUBLIC_KEY', 'PEAKET_VAPID_SUBJECT']);
  const derived = createPublicKey(createPrivateKey(secret.stringData.PEAKET_VAPID_PRIVATE_KEY)).export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(derived.x, 'base64url'), Buffer.from(derived.y, 'base64url')]).toString('base64url');
  assert.equal(secret.stringData.PEAKET_VAPID_PUBLIC_KEY, point);
  assert.match(secret.stringData.PEAKET_VAPID_SUBJECT, /^mailto:[^@\s]+@[^@\s]+$/);
  assert.notEqual(newVapidKeys().publicKey, vapid.publicKey, '실행마다 새 키를 만들어야 한다');
});

/** Deployment·ReplicaSet·Pod의 판단에 쓰는 칸만 담은 객체(kubectl get -o json의 모양) */
const DEPLOY_UID = 'd-uid-1';
const deployAt = (revision) => ({ metadata: { name: 'core-svc', uid: DEPLOY_UID, annotations: { 'deployment.kubernetes.io/revision': String(revision) } } });
const rsOf = (revision, hash, ownerUid = DEPLOY_UID) => ({
  metadata: { name: `core-svc-${hash}`, labels: { 'pod-template-hash': hash }, annotations: { 'deployment.kubernetes.io/revision': String(revision) }, ownerReferences: [{ kind: 'Deployment', uid: ownerUid }] },
});
const podOf = (name, hash, o = {}) => ({ metadata: { name, labels: { 'pod-template-hash': hash }, ...(o.deleting ? { deletionTimestamp: '2026-12-04T04:46:11Z' } : {}) } });

test('N-T19 ⑪-2 덧씌우기 켜기·끄기는 셀렉터의 파드가 모두 새 ReplicaSet이고 종료 중인 파드가 없을 때만 끝난다', () => {
  const deploy = deployAt(3);
  const sets = [rsOf(2, 'oldhash59f'), rsOf(3, 'newhash7c1')];
  // 새 파드만 있다
  assert.deepEqual(rolloutSettled(deploy, sets, [podOf('core-svc-newhash7c1-a', 'newhash7c1')]), { settled: true, hash: 'newhash7c1' });
  // rollout status는 끝났지만 옛 판 파드가 preStop·종료 처리 중이다(1차 창에서 본 꼴)
  const stopping = rolloutSettled(deploy, sets, [podOf('core-svc-newhash7c1-a', 'newhash7c1'), podOf('core-svc-oldhash59f-z', 'oldhash59f', { deleting: true })]);
  assert.equal(stopping.settled, false);
  assert.match(stopping.reason, /종료 중.*core-svc-oldhash59f-z/);
  // 옛 판 파드가 아직 지워지기 전이다
  const old = rolloutSettled(deploy, sets, [podOf('core-svc-newhash7c1-a', 'newhash7c1'), podOf('core-svc-oldhash59f-z', 'oldhash59f')]);
  assert.equal(old.settled, false);
  assert.match(old.reason, /옛 ReplicaSet.*core-svc-oldhash59f-z/);
  // 새 판 파드라도 종료 중이면 끝나지 않았다
  assert.equal(rolloutSettled(deploy, sets, [podOf('core-svc-newhash7c1-a', 'newhash7c1', { deleting: true })]).settled, false);
  // 파드가 없거나, 지금 판의 ReplicaSet을 못 찾거나(다른 소유자, 판 번호 없음) 끝난 것으로 보지 않는다(0건 통과 막기)
  assert.equal(rolloutSettled(deploy, sets, []).settled, false);
  assert.equal(rolloutSettled(deploy, [rsOf(2, 'oldhash59f'), rsOf(3, 'newhash7c1', 'other-uid')], [podOf('p', 'newhash7c1')]).settled, false);
  assert.equal(rolloutSettled({ metadata: { uid: DEPLOY_UID, annotations: {} } }, sets, [podOf('p', 'newhash7c1')]).settled, false);
  // 끄기(원래 명세로 되돌림)도 판이 하나 오른 새 ReplicaSet만 남아야 끝난다
  assert.deepEqual(rolloutSettled(deployAt(4), [...sets, rsOf(4, 'backhash2d0')], [podOf('core-svc-backhash2d0-b', 'backhash2d0')]), { settled: true, hash: 'backhash2d0' });
  assert.equal(rolloutSettled(deployAt(4), [...sets, rsOf(4, 'backhash2d0')], [podOf('core-svc-backhash2d0-b', 'backhash2d0'), podOf('core-svc-newhash7c1-a', 'newhash7c1', { deleting: true })]).settled, false);

  // 켜기(applyNotifyStage)·끄기(restoreNotifyStage)의 rollout 기다림 뒤에는 늘 옛 파드 기다림이 바로 붙는다(소스 경계, 주석 줄은 뺀다)
  const code = readFileSync(new URL('./e2e/notify-stage.mjs', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith('//'))
    .join('\n');
  const rollouts = code.match(/await rolloutStatus\(\);/g) ?? [];
  const settled = code.match(/await rolloutStatus\(\);\s*await waitRolloutSettled\(\);/g) ?? [];
  assert.ok(rollouts.length >= 2, `켜기·끄기의 rollout 기다림이 ${rollouts.length}곳이다`);
  assert.equal(settled.length, rollouts.length, '옛 파드 기다림 없이 끝나는 rollout 기다림이 있다');
});
