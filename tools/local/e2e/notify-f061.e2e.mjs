// F-06-1 RECLASS 남은 몫 kind 알림 한 줄기(T2, 계획 docs/review/plans/F-06-1.md §12, ADR-0421). 실제 데모 무대(lane4-demo)를 쓰므로
// Docker 잠금 안의 무대 창에서만 돌린다(계획 §12.10). 무대가 없으면 before가 준비 단계에서 까닭을 적고 멈춘다(건너뛰지 않는다).
// 준비: bash D:/ticketpass-locks/lock.sh take docker wave-notify-F-06-1, 무대 다시 세우기(계획 §12.4), tools/web-checks Playwright 설치(Docker 밖)
// 실행: PEAKET_NOTIFY_STAGE_KEEP=1 node --test --test-concurrency=1 --test-timeout=1800000 tools/local/e2e/notify-f061.e2e.mjs
//       (세 파일을 이어 돌린 뒤) node tools/local/e2e/notify-stage.mjs restore
// - I-T34 ①: 새 팬 계정 A가 로그인 수단을 이으면 identity Outbox → Kafka identity.login-methods-changed → core 알림 소비자 → A 주소로 메일 파일 한 줄과
//   A 구독으로 웹 푸시 봉투 하나(같은 사건으로 둘째 줄 없음)
// - N-T21 ④: 그 봉투는 시험이 만든 데모 VAPID 키(ES256·aud·12시간·sub)로 서명되고 구독 키로 풀리며 Chromium 웹 앱 푸시 워커가 같은 알림을 띄운다
// - N-T23 ⑥: A'가 B의 로그인 수단을 더해 병합을 확정하면 B 주소로 흡수 계정 완료 메일 한 줄, A'에 병합 통지(메일·웹 푸시), B 구독이 A' 쪽으로 옮겨진다
// - POL-034 ①: 병합 뒤 Kafka 사건 값·알림 작업·발송 기록·중복 키·알림함·서비스 로그에 B 주소가 없고 merge_notice_failed가 오르지 않는다
// - I-T34 ④: 구독 없는 계정 C(가입 마무리에서 휴대폰 동의·번호)가 로그인 수단을 이으면 메일 한 줄과 함께 그 번호로 [피켓] 문자 대체 파일 한 줄
// 계정은 실행마다 무작위 제공자 sub·주소(@example.test)로 새로 만든다. 데모 시드 계정(시연 S1~S9)은 쓰지 않는다.
// 기다림은 조건을 다시 묻는 것뿐이고 한도는 5분 [가정](계획 AC-1)이다. 한도를 넘으면 무대 진단(릴레이·토픽·파드)을 실패 글에 싣는다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueFanReauthToken, prepareDemoSecrets, readContract } from '../demo-auth.mjs';
import { DEMO_VERIFICATION_START, demoVerificationResult } from '../demo-verify.mjs';
import {
  applyNotifyStage,
  assertNotifyStageReady,
  decryptAes128gcm,
  deliverToChromium,
  demoSqlJson,
  deploymentLogs,
  fanRequest,
  kafkaTopicValues,
  keepNotifyStage,
  managementMetrics,
  newPushSubscription,
  registerPushSubscription,
  restoreNotifyStage,
  stageDiagnostics,
  verifyVapid,
  waitFor,
} from './notify-stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** 사건이 메일·봉투로 나오기까지 기다리는 한도(계획 AC-1의 5분 [가정]) */
const WAIT_MS = 5 * 60 * 1000;
/** identity.proto Provider(KAKAO 1·NAVER 2·GOOGLE 3) */
const PROVIDER = { KAKAO: 1, NAVER: 2, GOOGLE: 3 };
/** 데모 VAPID 봉투의 aud: 구독 주소(fcm.googleapis.com)의 출처(RFC 8292) */
const FCM_ORIGIN = 'https://fcm.googleapis.com';

let stage;
let sessionClient;
/** 덧씌우기를 켜기 시작했는가. 켜다가 던져도(명세 교체 뒤 rollout 시간 초과 등) after가 되돌린다(시험 리뷰 RV-K1-08) */
let applying = false;

before(
  async () => {
    // 무대 접속 정보·kubeconfig·Playwright가 없으면 여기서 그 목록으로 멈춘다(무대 없는 실패 확인의 정상 멈춤)
    assertNotifyStageReady({ browser: true });
    applying = true;
    stage = await applyNotifyStage({ sms: 'file' });
  },
  { timeout: 15 * 60 * 1000 },
);

after(async () => {
  sessionClient?.close();
  // 원래 명세 없이 흔적만 남은 경우 restore는 아무것도 지우지 않고 던진다(그 글이 실패로 보인다)
  if (applying && !keepNotifyStage()) await restoreNotifyStage();
});

// ─── identity gRPC(이 PC 19051 → NodePort, demo-auth.mjs와 같은 길) ───────────────

async function sessions() {
  if (sessionClient) return sessionClient;
  const grpc = await import('@grpc/grpc-js');
  const loader = await import('@grpc/proto-loader');
  const def = loader.loadSync(join(REPO, 'docs', 'api', 'proto', 'peaket', 'identity', 'v1', 'identity.proto'), { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true });
  const pkg = grpc.loadPackageDefinition(def);
  sessionClient = new pkg.peaket.identity.v1.SessionService(`127.0.0.1:${readContract().grpcPort ?? 19051}`, grpc.credentials.createInsecure());
  return sessionClient;
}

const unary = (client, method, req) => new Promise((ok, fail) => client[method](req, (err, value) => (err ? fail(err) : ok(value))));
const hex = (n = 6) => randomBytes(n).toString('hex');

/** 새 팬 계정과 세션(제공자 로그인 결과를 앱 서버가 넘기는 CreateSession). 주소·sub는 이번 실행에서만 쓴다 */
async function newFan(label, provider) {
  const tag = hex();
  const sub = `notify-e2e-${label}-${tag}`;
  const email = `notify-e2e-${label}-${tag}@example.test`;
  const r = await unary(await sessions(), 'CreateSession', { idempotency_key: `notify-e2e-${label}-${hex(8)}`, provider: PROVIDER[provider], provider_user_id: sub, email, email_verified: true });
  const s = r?.session;
  if (!s?.access_token) throw new Error(`CreateSession(${label})이 세션을 주지 않았다(연결 제안 등): ${JSON.stringify({ outcome: r?.outcome, new_account: r?.new_account })}`);
  return { label, provider, sub, email, accountId: s.account_id, sessionId: s.session_id, accessToken: s.access_token };
}

/** 재인증(IssueReauthToken) 뒤 로그인 수단 추가(AddProvider). 계정 설정 SCR-040 ②와 같은 RPC다 */
async function addProvider(fan, provider, providerUserId) {
  const reauth = await issueFanReauthToken({ sessionId: fan.sessionId, accountId: fan.accountId, provider: fan.provider, providerUserId: fan.sub, operation: 'LOGIN_METHOD_ADD' });
  return unary(await sessions(), 'AddProvider', { session_id: fan.sessionId, account_id: fan.accountId, reauth_token: reauth, provider: PROVIDER[provider], provider_user_id: providerUserId });
}

// ─── 무대 읽기 ──────────────────────────────────────────────────────────────

const uuidList = (ids) => ids.map((id) => `'${String(id).replace(/[^0-9a-f-]/gi, '')}'`).join(',');
/** 그 계정들의 남은 알림 작업(0이면 이번 사건 몫을 다 보냈다) */
const pendingJobs = (ids) => demoSqlJson('core', `select dedup_key, status from notification_job where account_id in (${uuidList(ids)})`);
/** 남은 작업이 없어질 때까지 기다린다. 그 뒤에 파일 줄 수를 세면 '둘째 줄 없음'을 시간이 아니라 조건으로 본다 */
const settled = (ids, what) => waitFor(async () => (await pendingJobs(ids)).length === 0, { what, timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
const deliveriesOf = (ids) => demoSqlJson('core', `select dedup_key, kind, account_id, channel, requested_channel, status from notification_delivery where account_id in (${uuidList(ids)}) order by sent_at`);
const keyRe = (kind, accountId, tail) => new RegExp(`^${kind}:[^:]+:${accountId}:${tail}$`);
const localPart = (email) => email.split('@')[0];
const digits = (s) => {
  const d = String(s ?? '').replace(/\D/g, '');
  return d.startsWith('82') ? `0${d.slice(2)}` : d;
};

/** 그 구독 해시로 간 봉투 가운데 그 종류인 것(구독 키로 풀어 본다) */
async function envelopesFor(sub, kind) {
  const out = [];
  for (const line of (await stage.pushLines()).filter((l) => l.endpointHash === sub.endpointHash)) {
    const payload = JSON.parse(decryptAes128gcm(line.body, sub));
    if (payload.kind === kind) out.push({ line, payload });
  }
  return out;
}

/** identity merge_notice_failed_total 합(지표가 등록돼 있지 않으면 실패: 0을 잘못 통과로 세지 않는다) */
async function mergeNoticeFailed() {
  const text = await managementMetrics({ namespace: 'core', deployment: 'identity-svc', container: 'app', port: 9464 });
  // identity /metrics는 OpenMetrics라 카운터 묶음 이름에 _total이 없다(# TYPE merge_notice_failed counter, kind 1차 창 TO-K4). 표본 줄은 _total을 단다
  assert.match(text, /^# TYPE merge_notice_failed(?:_total)? counter$/m, 'identity 지표에 merge_notice_failed 카운터가 없다');
  return [...text.matchAll(/^merge_notice_failed_total(?:\{[^}]*\})? ([0-9.e+]+)$/gm)].reduce((n, m) => n + Number(m[1]), 0);
}

// ─── 흐름(파일 안 시험이 함께 쓴다. 먼저 부른 시험이 한 번 돌리고 다음 시험은 그 결과를 쓴다) ───

let linked;
/** I-T34 ①·N-T21 ④: 계정 A가 구독을 넣고 로그인 수단(구글)을 잇는다 */
function linkedFlow() {
  linked ??= (async () => {
    const a = await newFan('a', 'KAKAO');
    const sub = newPushSubscription();
    await registerPushSubscription(a.accessToken, sub);
    const add = await addProvider(a, 'GOOGLE', `notify-e2e-a2-${hex()}`);
    assert.equal(add?.result, 'ADD_PROVIDER_RESULT_LINKED', `계정 A의 로그인 수단 추가 결과: ${JSON.stringify(add)}`);
    const mailKey = keyRe('LOGIN_METHOD_LINKED', a.accountId, 'EMAIL');
    await waitFor(async () => (await stage.mailLines()).some((l) => l.to === a.email && mailKey.test(l.messageKey)), { what: `계정 A의 LOGIN_METHOD_LINKED 메일 파일 줄`, timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
    await waitFor(async () => (await envelopesFor(sub, 'LOGIN_METHOD_LINKED')).length > 0, { what: '계정 A 구독의 LOGIN_METHOD_LINKED 웹 푸시 봉투', timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
    await settled([a.accountId], '계정 A의 알림 작업이 모두 끝남');
    const mails = (await stage.mailLines()).filter((l) => l.to === a.email && mailKey.test(l.messageKey));
    const envelopes = await envelopesFor(sub, 'LOGIN_METHOD_LINKED');
    return { a, sub, mails, envelopes };
  })();
  return linked;
}

let merged;
/** N-T23 ⑥·POL-034 ①: 대표 계정 P(지금 계정)가 B의 로그인 수단(네이버)을 더해 병합을 확정한다. 둘 다 가입 마무리 전이라 지금 계정이 대표다(identity §2.1) */
function mergeFlow() {
  merged ??= (async () => {
    const p = await newFan('p', 'KAKAO');
    const b = await newFan('b', 'NAVER');
    const subP = newPushSubscription();
    const subB = newPushSubscription();
    await registerPushSubscription(p.accessToken, subP);
    await registerPushSubscription(b.accessToken, subB);
    const failedBefore = await mergeNoticeFailed();
    // 무대 노드 시계와 이 PC 시계가 조금 어긋나도 이번 흐름 로그를 놓치지 않게 앞당겨 읽는다
    const sinceMs = Date.now() - 60_000;
    const add = await addProvider(p, 'NAVER', b.sub);
    assert.equal(add?.result, 'ADD_PROVIDER_RESULT_OTHER_ACCOUNT', `B의 로그인 수단을 더한 결과: ${JSON.stringify(add)}`);
    assert.ok(add.merge_proposal_id, '병합 제안 ID가 없다: core·purchase·ticket의 병합 확인 gRPC가 답하지 않았다(core 50051, 계획 §12.3 ③·§12.8)');
    const reauth = await issueFanReauthToken({ sessionId: p.sessionId, accountId: p.accountId, provider: p.provider, providerUserId: p.sub, operation: 'ACCOUNT_MERGE' });
    const confirm = await fanRequest({ accessToken: p.accessToken, method: 'POST', path: `/v1/identity/merge-proposals/${encodeURIComponent(add.merge_proposal_id)}/confirmation`, headers: { 'x-reauth-token': reauth } });
    assert.equal(confirm.status, 202, `병합 확정 → ${confirm.status} ${String(confirm.text ?? '').slice(0, 400)}`);

    const absorbedKey = keyRe('ACCOUNT_MERGED_ABSORBED', b.accountId, 'EMAIL');
    const primaryKey = keyRe('ACCOUNT_MERGED', p.accountId, 'EMAIL');
    await waitFor(async () => (await stage.mailLines()).some((l) => l.to === b.email && absorbedKey.test(l.messageKey)), { what: '흡수 계정 B 주소의 ACCOUNT_MERGED_ABSORBED 메일 파일 줄(MergeNoticeService, 계획 §12.3 ④)', timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
    await waitFor(async () => (await stage.mailLines()).some((l) => l.to === p.email && primaryKey.test(l.messageKey)), { what: '대표 계정 P 주소의 ACCOUNT_MERGED 메일 파일 줄(identity.accounts-merged)', timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
    await waitFor(async () => (await envelopesFor(subB, 'ACCOUNT_MERGED')).length > 0, { what: 'P 쪽으로 옮겨진 B 구독의 ACCOUNT_MERGED 웹 푸시 봉투', timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
    await settled([p.accountId, b.accountId], '병합한 두 계정의 알림 작업이 모두 끝남');
    const mails = await stage.mailLines();
    return {
      p,
      b,
      subB,
      sinceMs,
      failedBefore,
      absorbedMails: mails.filter((l) => l.to === b.email && absorbedKey.test(l.messageKey)),
      primaryMails: mails.filter((l) => l.to === p.email && primaryKey.test(l.messageKey)),
      movedEnvelopes: await envelopesFor(subB, 'ACCOUNT_MERGED'),
    };
  })();
  return merged;
}

// ─── 시험 ───────────────────────────────────────────────────────────────────

test('I-T34 ① kind에서 로그인 수단을 이으면 identity 사건이 Kafka를 거쳐 그 계정 주소로 메일 파일 한 줄과 웹 푸시 봉투 하나가 간다', async () => {
  const { a, mails, envelopes } = await linkedFlow();
  assert.equal(mails.length, 1, `계정 A의 LOGIN_METHOD_LINKED 메일 줄 수: ${mails.length}`);
  assert.equal(envelopes.length, 1, `계정 A 구독의 LOGIN_METHOD_LINKED 봉투 수: ${envelopes.length}`);
  // 발송 기록: 그 사건의 이메일·웹 푸시가 하나씩 SENT. 살아 있는 구독으로 보냈으므로 문자 대체는 없다
  const rows = (await deliveriesOf([a.accountId])).filter((d) => d.kind === 'LOGIN_METHOD_LINKED');
  assert.deepEqual(rows.map((d) => `${d.channel}:${d.status}`).sort(), ['EMAIL:SENT', 'WEB_PUSH:SENT']);
  assert.deepEqual((await stage.smsLines()).filter((l) => String(l.messageKey).includes(a.accountId)), []);
});

test('N-T21 ④ kind 웹 푸시 봉투는 시험이 만든 데모 VAPID 키로 서명되고 구독 키로 풀리며 Chromium 푸시 워커가 같은 알림을 띄운다', async () => {
  const { mails, envelopes } = await linkedFlow();
  assert.equal(envelopes.length, 1);
  const { line, payload } = envelopes[0];
  verifyVapid(line.headers.authorization, { publicKey: stage.vapid.publicKey, audience: FCM_ORIGIN, subject: stage.vapid.subject, nowMs: Date.parse(line.at) });
  assert.equal(line.headers['content-encoding'], 'aes128gcm');
  // 같은 사건의 메일과 같은 제목·본문이다(채널만 다르다)
  assert.equal(payload.title, mails[0].subject);
  assert.equal(payload.body, mails[0].body);
  const plaintext = decryptAes128gcm(line.body, (await linkedFlow()).sub);
  const shown = await deliverToChromium({ origin: readContract().origins.www, plaintext });
  const same = shown.filter((n) => n.title === payload.title);
  assert.equal(same.length, 1, `푸시 워커가 띄운 알림: ${JSON.stringify(shown)}`);
  assert.equal(same[0].body, payload.body);
});

test('N-T23 ⑥ kind에서 병합을 확정하면 흡수 계정 주소로 완료 메일 한 줄, 대표 계정에 병합 통지가 가고 흡수 계정 구독이 대표 계정으로 옮겨진다', async () => {
  const { p, b, subB, absorbedMails, primaryMails, movedEnvelopes } = await mergeFlow();
  assert.equal(absorbedMails.length, 1, `B 주소의 흡수 계정 완료 메일 줄 수: ${absorbedMails.length}`);
  assert.equal(primaryMails.length, 1, `P 주소의 병합 통지 메일 줄 수: ${primaryMails.length}`);
  // 두 통지는 같은 병합(mergeId)이다: gRPC로 받은 흡수 통지와 Kafka로 받은 대표 통지의 대상 칸이 같다
  assert.equal(absorbedMails[0].messageKey.split(':')[1], primaryMails[0].messageKey.split(':')[1]);
  // B 구독은 P 계정에 묶였고, P에게 간 병합 웹 푸시가 그 구독으로도 나갔다
  const rows = await demoSqlJson('core', `select account_id from push_subscription where endpoint_hash = '${subB.endpointHash.replace(/[^A-Za-z0-9_-]/g, '')}'`);
  assert.deepEqual(rows, [{ account_id: p.accountId }]);
  assert.equal(movedEnvelopes.length, 1, `옮겨진 B 구독의 ACCOUNT_MERGED 봉투 수: ${movedEnvelopes.length}`);
  const sent = (await deliveriesOf([p.accountId, b.accountId])).map((d) => `${d.kind}:${d.account_id === p.accountId ? 'P' : 'B'}:${d.channel}:${d.status}`);
  assert.ok(sent.includes('ACCOUNT_MERGED_ABSORBED:B:EMAIL:SENT'), `발송 기록: ${sent.join(', ')}`);
  assert.ok(sent.includes('ACCOUNT_MERGED:P:EMAIL:SENT'), `발송 기록: ${sent.join(', ')}`);
  assert.ok(sent.includes('ACCOUNT_MERGED:P:WEB_PUSH:SENT'), `발송 기록: ${sent.join(', ')}`);
});

test('POL-034 ① kind 병합 뒤 Kafka 사건 값·알림 작업·발송 기록·서비스 로그에 흡수 계정 주소가 없고 merge_notice_failed가 오르지 않는다', async () => {
  const { p, b, sinceMs, failedBefore, absorbedMails } = await mergeFlow();
  const mergeId = absorbedMails[0].messageKey.split(':')[1];
  const secrets = [b.email, localPart(b.email)];
  const clean = (what, text) => {
    for (const s of secrets) assert.ok(!String(text).includes(s), `${what}에 흡수 계정 주소(${s === b.email ? '전체' : '앞부분'})가 있다`);
  };
  // Kafka identity.accounts-merged: 이번 병합 사건이 있고(0건 통과 아님) 그 값에 주소가 없다
  const events = (await kafkaTopicValues('identity.accounts-merged')).filter((v) => v.includes(b.accountId));
  assert.ok(events.length >= 1, 'identity.accounts-merged에 이번 병합 사건이 없다');
  assert.ok(events.some((v) => v.includes(mergeId) && v.includes(p.accountId)), '병합 사건 값에 mergeId·대표 계정이 없다');
  clean('Kafka identity.accounts-merged 값', events.join('\n'));
  // core 알림 표: 작업·발송 기록·중복 키·알림함(두 계정 몫)
  const ids = uuidList([p.accountId, b.accountId]);
  const deliveries = await demoSqlJson('core', `select * from notification_delivery where account_id in (${ids})`);
  assert.ok(deliveries.some((d) => d.kind === 'ACCOUNT_MERGED_ABSORBED' && d.account_id === b.accountId), '흡수 계정 통지 발송 기록이 없다');
  clean('notification_delivery', JSON.stringify(deliveries));
  clean('notification_job', JSON.stringify(await demoSqlJson('core', `select * from notification_job where account_id in (${ids})`)));
  const dedup = await demoSqlJson('core', `select * from notification_dedup where dedup_key like '%${b.accountId}%' or dedup_key like '%${p.accountId}%'`);
  assert.ok(dedup.length >= 1, '두 계정의 중복 키가 없다');
  clean('notification_dedup', JSON.stringify(dedup));
  clean('notification_inbox', JSON.stringify(await demoSqlJson('core', `select * from notification_inbox where account_id in (${ids})`)));
  // 서비스 로그(이번 흐름 뒤): core 알림, identity 서비스, identity Outbox 릴레이
  for (const o of [
    { namespace: 'core', deployment: 'core-svc', container: 'app' },
    { namespace: 'core', deployment: 'identity-svc', container: 'app' },
    { namespace: 'core', deployment: 'identity-svc-outbox-relay', container: 'relay' },
  ]) {
    clean(`${o.deployment} 로그`, await deploymentLogs({ ...o, sinceMs }));
  }
  // 흡수 계정 통지 gRPC는 실패하지 않았다
  assert.equal(await mergeNoticeFailed(), failedBefore, 'identity merge_notice_failed_total이 올랐다');
});

test('I-T34 ④ kind에서 구독 없는 계정이 로그인 수단을 이으면 메일 한 줄과 함께 그 계정 번호로 문자 대체 파일 대역 한 줄이 생긴다', async () => {
  const c = await newFan('c', 'GOOGLE');
  const phone = `010${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
  // 계정 번호는 휴대폰 본인확인이 확인한 값만 들어간다(ADR-0631)
  const start = await fanRequest({ accessToken: c.accessToken, method: 'POST', path: '/v1/identity/verifications', body: DEMO_VERIFICATION_START });
  assert.equal(start.status, 201, `계정 C의 본인확인 시작 → ${start.status}`);
  const { verificationId } = start.json;
  const verified = await fanRequest({
    accessToken: c.accessToken,
    method: 'POST',
    path: `/v1/identity/verifications/${verificationId}/result`,
    body: demoVerificationResult({ verificationId, person: `notify-e2e-${c.accountId}`, phone, idvSecret: prepareDemoSecrets().secrets.idvSecret }),
  });
  assert.equal(verified.status, 200, `계정 C의 본인확인 확정 → ${verified.status}`);
  const signup = await fanRequest({
    accessToken: c.accessToken,
    method: 'POST',
    path: '/v1/identity/signup-completions',
    body: { ageOver14: true, consents: { terms: true, privacy: true, marketing: false }, nickname: `ne2e_${hex(3)}` },
  });
  assert.equal(
    signup.status,
    200,
    `계정 C의 가입 마무리가 데모 무대에서 막혔다 → ${signup.status} ${String(signup.text ?? '').slice(0, 300)}. 그러면 kind 문자 증거는 F-06-9 갈래 B(예매 확정 알림톡 → 문자 대체)만 남는다(계획 §12.1·§12.8)`,
  );
  const add = await addProvider(c, 'NAVER', `notify-e2e-c2-${hex()}`);
  assert.equal(add?.result, 'ADD_PROVIDER_RESULT_LINKED', `계정 C의 로그인 수단 추가 결과: ${JSON.stringify(add)}`);

  const mailKey = keyRe('LOGIN_METHOD_LINKED', c.accountId, 'EMAIL');
  const smsKey = keyRe('LOGIN_METHOD_LINKED', c.accountId, 'SMS:fallback');
  await waitFor(async () => (await stage.smsLines()).some((l) => smsKey.test(l.messageKey)), { what: '계정 C의 LOGIN_METHOD_LINKED 문자 대체 파일 줄(웹 푸시를 쓸 수 없음, 계획 §12.3 ⑤)', timeoutMs: WAIT_MS, diagnose: stageDiagnostics });
  await settled([c.accountId], '계정 C의 알림 작업이 모두 끝남');
  const mails = (await stage.mailLines()).filter((l) => l.to === c.email && mailKey.test(l.messageKey));
  const texts = (await stage.smsLines()).filter((l) => smsKey.test(l.messageKey));
  assert.equal(mails.length, 1, `계정 C의 메일 줄 수: ${mails.length}`);
  assert.equal(texts.length, 1, `계정 C의 문자 대체 줄 수: ${texts.length}`);
  // 그 계정 번호로, 같은 사건 메일과 같은 제목·본문에 [피켓] 머리(d5 §9.1.1 '발신 이름'). 알림톡 종류 없이 문자로 나갔다
  assert.equal(digits(texts[0].to), phone);
  assert.equal(texts[0].body, `[피켓] ${mails[0].subject}\n${mails[0].body}`);
  assert.equal(texts[0].kind, undefined, `문자 대체에 알림톡 종류가 실렸다: ${texts[0].kind}`);
  // 발송 기록은 SMS로 남고, 작업·기록에 번호가 없다
  const rows = (await deliveriesOf([c.accountId])).filter((d) => d.kind === 'LOGIN_METHOD_LINKED');
  assert.ok(rows.some((d) => d.channel === 'SMS' && d.requested_channel === 'SMS' && d.status === 'SENT'), `발송 기록: ${JSON.stringify(rows)}`);
  const stored = JSON.stringify([rows, await demoSqlJson('core', `select * from notification_dedup where dedup_key like '%${c.accountId}%'`)]);
  assert.ok(!stored.includes(phone), '알림 기록·중복 키에 전화번호가 있다');
});
