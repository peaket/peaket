// GAT-250 F-06-6 ⑨~⑫: 데모(D)의 알림 항목. 데모 비밀 파일의 허용 목록이 core-svc Secret으로만 가고,
// 클라우드 데모 계획(deploy/demo/cloud-plan.yaml)에 알림 칸(기본 꺼짐·허용 목록 수신자만)과 알림 상한 비용이 들어간다.
// 정본: ADR-0420 결정 1·6·8, ADR-0410 결정 4·5, docs/planning/05-portfolio-scope.md §3·§5,
// 계획 docs/review/plans/F-06-6.md §12.4.6·§12.6 RC-7·RC-8·§12.8 ⑨~⑫. 단가·건수는 계획의 [가정]이라 파일에서 읽어 따로 계산한다.
// - 실제 클라우드·kind·Docker를 부르지 않는다. 값의 산술과 생성 객체만 본다.
// - 주소·번호는 예약 도메인(peaket.example)과 010-0000-00xx 꼴만 쓴다.
// 실행(저장소 뿌리): node --test tools/local/demo-notify.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { demoNotifyEnv, demoSecrets } from './demo-objects.mjs';
// 새 이름(notifyKrwOf·NOTIFY_ALLOWLIST_ENV)은 구현 전 트리에 없다. 이름 가져오기로 쓰면 파일 전체가 읽히지 않아 ⑨도 함께 멈추므로 이름공간으로 읽는다
import * as cloudPlan from './demo/cloud-plan.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEMO_MJS = join(REPO, 'tools', 'local', 'demo.mjs');
const ALLOWLIST_ENV = 'PEAKET_NOTIFY_TEST_ALLOWLIST';
const ALLOW_PHONE = '010-0000-0042';
const ALLOW_PHONE_DIGITS = '01000000042';
const ALLOW_MAIL = 'demo-allow@peaket.example';

const readPlan = () => parseYaml(readFileSync(cloudPlan.CLOUD_PLAN_FILE, 'utf8'));

/** demoSecrets가 요구하는 시험용 키(값은 가짜다, demo-objects.test.mjs와 같은 모양) */
function demoSecretKeys() {
  return {
    dbPassword: 'abcdefghijklmnop',
    idvSecret: 'idv-secret',
    pgSim: { secretKey: 'sim_sk_x', clientKey: 'sim_ck_x' },
    tokenKeys: { fan: { privateJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd', kid: 'fan' } } },
    pepperKey: 'pepper',
    totpKey: 'totp',
    internalToken: 'internal',
    admission: { privateJwk: { kty: 'EC', d: 'd' }, jwks: { keys: [] } },
    ecdh: { privateJwk: { kty: 'EC', d: 'd' }, publicJwk: { kty: 'EC', x: 'x', y: 'y' } },
  };
}

/** 시간당 달러 합 × 환율 × TTL의 올림(정본 BAT-086 산술, CP-01과 같은 뜻). 파일 값에서 시험이 따로 계산한다 */
function infraKrwOf(plan) {
  let hourlyUsd = 0;
  for (const c of plan.components) hourlyUsd += Number(c.hourlyUsd);
  return Math.ceil(hourlyUsd * Number(plan.fxKrwPerUsd) * Number(plan.ttlHours));
}

/** 계획 §12.4.6의 알림 상한 비용: 켠 채널마다 상한 건수 × 단가(원, 달러면 환율로), 합의 올림. notify.enabled와 상관없이 센다 */
function expectedNotifyKrw(plan) {
  const fx = Number(plan.fxKrwPerUsd);
  let sum = 0;
  for (const c of plan.notify.channels) {
    if (c.enabled !== true) continue;
    sum += c.maxMessages * (c.unitKrw !== undefined ? c.unitKrw : c.unitUsd * fx);
  }
  return Math.ceil(sum);
}

const channel = (plan, key) => plan.notify.channels.find((c) => c.key === key);

test('GAT-250 F-06-6 ⑨ demoNotifyEnv가 testAllowlist(글자·배열)를 PEAKET_NOTIFY_TEST_ALLOWLIST로 옮기고 없으면 넣지 않으며, demoSecrets가 만든 객체 가운데 demo-core Secret 밖에는 그 값이 없다', () => {
  // 글자면 그대로, 배열이면 앞뒤 공백을 뺀 빈 아닌 것들을 쉼표로 잇는다
  assert.deepEqual(demoNotifyEnv({ testAllowlist: `${ALLOW_PHONE}, ${ALLOW_MAIL}` }), { [ALLOWLIST_ENV]: `${ALLOW_PHONE}, ${ALLOW_MAIL}` });
  assert.deepEqual(demoNotifyEnv({ testAllowlist: [` ${ALLOW_PHONE} `, '', '  ', ALLOW_MAIL] }), { [ALLOWLIST_ENV]: `${ALLOW_PHONE},${ALLOW_MAIL}` });

  // 없거나 비면 넣지 않는다(core-svc가 시작 전에 멈춰 빠진 것을 드러낸다, ADR-0420 결정 1)
  const mail = { from: 'no-reply@notify.peaket.example', fromDomain: 'notify.peaket.example', configurationSet: 'peaket-notify', snsTopicArn: 'arn:aws:sns:ap-northeast-2:000000000000:t', ratePerSec: 1 };
  for (const empty of [undefined, null, '', '   ', [], ['', '  ']]) {
    const env = demoNotifyEnv({ sesRegion: 'ap-northeast-2', mail, testAllowlist: empty });
    assert.equal(env.PEAKET_NOTIFY_MAIL_PROVIDER, 'ses', `${JSON.stringify(empty)}: 메일 값은 그대로 옮긴다`);
    assert.equal(Object.hasOwn(env, ALLOWLIST_ENV), false, `${JSON.stringify(empty)}: 빈 허용 목록을 넣었다`);
  }

  // 메일 값과 함께 있으면 둘 다 간다
  const both = demoNotifyEnv({ sesRegion: 'ap-northeast-2', mail, testAllowlist: [ALLOW_MAIL, ALLOW_PHONE] });
  assert.equal(both.PEAKET_NOTIFY_MAIL_PROVIDER, 'ses');
  assert.equal(both[ALLOWLIST_ENV], `${ALLOW_MAIL},${ALLOW_PHONE}`);

  // 값은 demo-core Secret에만 들어간다
  const secrets = demoSecrets({
    keys: { ...demoSecretKeys(), notify: { sesRegion: 'ap-northeast-2', mail, testAllowlist: [ALLOW_PHONE, ALLOW_MAIL] } },
    bootstrap: { version: 1, accounts: [], promoters: [] },
  });
  const core = secrets.filter((s) => s.metadata?.name === 'demo-core');
  assert.equal(core.length, 1, 'demo-core Secret이 하나가 아니다');
  assert.equal(core[0].kind, 'Secret');
  assert.equal(core[0].metadata.namespace, 'core');
  assert.equal(core[0].stringData[ALLOWLIST_ENV], `${ALLOW_PHONE},${ALLOW_MAIL}`);
  const others = secrets.filter((s) => s.metadata?.name !== 'demo-core');
  assert.ok(others.length >= 10, `비교할 다른 Secret이 너무 적다(${others.length})`);
  for (const s of others) {
    const text = JSON.stringify(s);
    for (const value of [ALLOW_PHONE, ALLOW_PHONE_DIGITS, ALLOW_MAIL, ALLOWLIST_ENV]) {
      assert.equal(text.includes(value), false, `${s.metadata?.name}에 허용 목록(${value === ALLOWLIST_ENV ? '이름' : '값'})이 있다`);
    }
  }
});

test('GAT-250 F-06-6 ⑩ cloud-plan.yaml의 notify 칸(꺼짐·allowlist-only·PEAKET_NOTIFY_TEST_ALLOWLIST·notify/test-allowlist·알림톡 꺼짐)과 checkCloudPlan의 notifyKrw·estimatedKrw = infraKrw + notifyKrw', () => {
  const plan = readPlan();
  const n = plan.notify;
  assert.ok(n && typeof n === 'object', 'cloud-plan.yaml에 notify 칸이 없다');
  assert.equal(n.enabled, false, '데모 알림은 기본 꺼짐이다');
  assert.equal(n.recipients, 'allowlist-only');
  assert.equal(n.allowlistEnv, ALLOWLIST_ENV);
  assert.equal(n.allowlistSecretRef, 'notify/test-allowlist');
  assert.ok(Number.isInteger(n.maxRecipients) && n.maxRecipients >= 1, `maxRecipients: ${n.maxRecipients}`);
  assert.deepEqual(n.channels.map((c) => c.key).sort(), ['alimtalk', 'email', 'sms', 'web-push']);
  assert.deepEqual(
    Object.fromEntries(n.channels.map((c) => [c.key, c.provider])),
    { email: 'ses', 'web-push': 'vapid', sms: 'solapi', alimtalk: 'solapi' },
  );
  assert.equal(channel(plan, 'alimtalk').enabled, false, '알림톡은 템플릿 심사 전(T4)이라 켤 수 없다');
  assert.ok(plan.cleanup.some((c) => (typeof c === 'string' ? c : c.key) === 'notify'), '정리 차례에 notify가 없다');

  // 검사기가 내보내는 이름·정리 항목
  assert.equal(cloudPlan.NOTIFY_ALLOWLIST_ENV, ALLOWLIST_ENV);
  assert.ok(cloudPlan.REQUIRED_CLEANUP.includes('notify'), `REQUIRED_CLEANUP: ${cloudPlan.REQUIRED_CLEANUP.join(',')}`);

  // 산술: 파일 값으로 따로 계산한 알림 상한 비용과 기반 비용
  const notify = expectedNotifyKrw(plan);
  const infra = infraKrwOf(plan);
  assert.ok(notify > 0, '계획 §12.4.6은 메일 채널을 켠다(상한 건수 × 단가 > 0). 0이면 이 산술 단언이 비어 버린다');
  assert.equal(typeof cloudPlan.notifyKrwOf, 'function', 'cloud-plan.mjs에 notifyKrwOf가 없다');
  assert.equal(cloudPlan.notifyKrwOf(plan), notify);
  const r = cloudPlan.checkCloudPlan(plan);
  assert.equal(r.ok, true, r.problems.join('\n'));
  assert.equal(r.notifyKrw, notify);
  assert.equal(r.infraKrw, infra);
  assert.equal(r.estimatedKrw, infra + notify);
  assert.ok(r.estimatedKrw <= r.budgetKrw);
});

test('GAT-250 F-06-6 ⑪ notify 칸 규칙을 어기면 각각 ok: false이고 문제 문구가 그 칸·채널 키를 말한다', () => {
  const base = readPlan();
  const baseResult = cloudPlan.checkCloudPlan(base);
  assert.equal(baseResult.ok, true, `기준 파일이 통과하지 않는다: ${baseResult.problems.join('\n')}`);
  /** [이름, 고치기, 문구에 모두 있어야 할 낱말] */
  const cases = [
    ['notify 칸 없음', (p) => delete p.notify, ['notify']],
    ['enabled가 참·거짓 아님', (p) => (p.notify.enabled = 'false'), ['enabled']],
    ['recipients가 allowlist-only 아님', (p) => (p.notify.recipients = 'all'), ['recipients']],
    ['allowlistEnv가 다름', (p) => (p.notify.allowlistEnv = 'PEAKET_NOTIFY_ALLOWLIST'), ['allowlistEnv']],
    ['allowlistSecretRef에 peaket/ 앞머리', (p) => (p.notify.allowlistSecretRef = 'peaket/demo/notify/test-allowlist'), ['allowlistSecretRef']],
    ['maxRecipients 0', (p) => (p.notify.maxRecipients = 0), ['maxRecipients']],
    ['channels 빔', (p) => (p.notify.channels = []), ['channels']],
    ['채널 provider 없음', (p) => delete channel(p, 'email').provider, ['email', 'provider']],
    [
      '알림톡 켬',
      (p) => {
        // 건수·단가는 맞게 둔다: 알림톡을 켠 것만으로 막혀야 한다
        const a = channel(p, 'alimtalk');
        a.enabled = true;
        a.maxMessages = 1;
        delete a.unitUsd;
        a.unitKrw = 13;
      },
      ['alimtalk'],
    ],
    ['켠 채널의 maxMessages 없음', (p) => delete channel(p, 'email').maxMessages, ['email', 'maxMessages']],
    [
      '켠 채널의 단가 둘',
      (p) => {
        const e = channel(p, 'email');
        e.unitKrw = 1;
        e.unitUsd = 0.00016;
      },
      ['email'],
    ],
    [
      '켠 채널의 단가 음수',
      (p) => {
        const e = channel(p, 'email');
        delete e.unitKrw;
        e.unitUsd = -0.00016;
      },
      ['email'],
    ],
    ['정리 차례에 notify 없음', (p) => (p.cleanup = p.cleanup.filter((c) => (typeof c === 'string' ? c : c.key) !== 'notify')), ['notify']],
  ];
  for (const [label, mutate, words] of cases) {
    const plan = structuredClone(base);
    // 계획 §12.4.6은 메일 채널을 켠다. 메일 채널 규칙은 켠 채널에만 걸리므로 켠 상태를 먼저 확인한다
    if (label.startsWith('켠 채널')) assert.equal(channel(plan, 'email').enabled, true, `${label}: 기준 파일의 메일 채널이 꺼져 있다`);
    mutate(plan);
    const r = cloudPlan.checkCloudPlan(plan);
    assert.equal(r.ok, false, `${label}: 통과했다`);
    assert.ok(
      r.problems.some((p) => words.every((w) => p.includes(w))),
      `${label}: 문제 문구에 ${words.join('·')}가 없다: ${r.problems.join(' / ')}`,
    );
  }
});

test('GAT-250 F-06-6 ⑫ 알림 상한 비용 때문에 1원 넘으면 실패(문구에 예산)·딱 같으면 통과, demo.mjs cloud-plan --check --json에 수 notifyKrw와 ok: true', () => {
  // 기반 구성·환율·TTL은 저장소 파일 값, 알림 칸은 이 시험이 맞는 꼴로 따로 채운다(파일의 [가정] 단가에 기대지 않는다)
  const plan = structuredClone(readPlan());
  plan.cleanup = [...plan.cleanup.filter((c) => (typeof c === 'string' ? c : c.key) !== 'notify'), { key: 'notify', label: '데모 발송 키 폐기와 허용 목록 비우기' }];
  // 시험 값: 웹 푸시 100건 × 0원 + 문자 20건 × 18원 = 360원. 꺼진 채널(메일·알림톡)은 세지 않는다
  plan.notify = {
    enabled: false,
    recipients: 'allowlist-only',
    allowlistEnv: ALLOWLIST_ENV,
    allowlistSecretRef: 'notify/test-allowlist',
    maxRecipients: 3,
    channels: [
      { key: 'email', provider: 'ses', enabled: false, maxMessages: 100, unitUsd: 0.00016 },
      { key: 'web-push', provider: 'vapid', enabled: true, maxMessages: 100, unitKrw: 0 },
      { key: 'sms', provider: 'solapi', enabled: true, maxMessages: 20, unitKrw: 18 },
      { key: 'alimtalk', provider: 'solapi', enabled: false, maxMessages: 0, unitKrw: 13 },
    ],
  };
  const NOTIFY_KRW = 360;
  const infra = infraKrwOf(plan);

  const roomy = cloudPlan.checkCloudPlan({ ...plan, budgetKrw: infra + NOTIFY_KRW + 1_000 });
  assert.equal(roomy.ok, true, roomy.problems.join('\n'));
  assert.equal(roomy.notifyKrw, NOTIFY_KRW);
  assert.equal(roomy.infraKrw, infra);
  assert.equal(roomy.estimatedKrw, infra + NOTIFY_KRW);

  // 딱 같으면 통과(≤)
  const exact = cloudPlan.checkCloudPlan({ ...plan, budgetKrw: infra + NOTIFY_KRW });
  assert.equal(exact.ok, true, `예산과 딱 같으면 통과여야 한다: ${exact.problems.join('\n')}`);
  // 기반 비용만으로는 예산 안인데 알림 상한 비용 때문에 1원 넘는다
  const over = cloudPlan.checkCloudPlan({ ...plan, budgetKrw: infra + NOTIFY_KRW - 1 });
  assert.equal(over.ok, false, '알림 상한 비용 때문에 예산을 1원 넘겼는데 통과했다');
  assert.ok(over.problems.some((p) => p.includes('예산')), over.problems.join('\n'));

  // notify.enabled를 켜도 끄도 같은 상한 비용을 센다(켜도 예산 안이어야 한다)
  const on = cloudPlan.checkCloudPlan({ ...plan, notify: { ...plan.notify, enabled: true }, budgetKrw: infra + NOTIFY_KRW });
  assert.equal(on.notifyKrw, NOTIFY_KRW);
  assert.equal(on.ok, true, on.problems.join('\n'));

  // 달러 단가 채널: 100건 × 0.00016달러 × 환율을 원 단가 채널과 더해 올린다
  const withMail = structuredClone(plan);
  channel(withMail, 'email').enabled = true;
  assert.equal(cloudPlan.checkCloudPlan({ ...withMail, budgetKrw: 10_000_000 }).notifyKrw, Math.ceil(100 * 0.00016 * Number(plan.fxKrwPerUsd) + 360));

  // 명령: 저장소 파일 그대로의 결과를 JSON으로 낸다
  const out = spawnSync(process.execPath, [DEMO_MJS, 'cloud-plan', '--check', '--json'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(out.status, 0, `cloud-plan --check 끝 코드 ${out.status}: ${out.stderr}`);
  const json = JSON.parse(out.stdout);
  const file = cloudPlan.checkCloudPlan(readPlan());
  assert.equal(json.ok, true);
  assert.equal(typeof json.notifyKrw, 'number', 'JSON에 notifyKrw(수)가 없다');
  assert.equal(json.notifyKrw, expectedNotifyKrw(readPlan()));
  assert.equal(json.estimatedKrw, file.estimatedKrw);
});
