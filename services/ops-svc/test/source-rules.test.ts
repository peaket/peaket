// 관제·포렌식·분석·봇 방어·고객 지원 코드 전체에 거는 코드 규칙(CLEANUP-ops, 2026-12-24).
// 정본: docs/security/asvs/control-tower.md·forensic-replay.md·analytics.md·bot-defense.md·support.md의 V1·V3·V11·V14·V15 행.
// 실행 시험으로는 '쓰지 않는다'를 볼 수 없는 통제만 원본 글자로 본다. 주석은 지우고 본다. ESLint가 막는 것과 겹치는 규칙은 뒤에 막음 주석(eslint-disable)이 들어와도 여기서 잡는다.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SCREENS = ['apps/console-host/src', 'apps/widgets', 'apps/forensics/src', 'apps/web/src/_pages/inquiries', 'apps/web/src/_pages/inquiry-detail', 'apps/web/src/_pages/inquiry-new', 'apps/partner/src/_pages/sales-live'];
/** 봇 방어 화면(행동 신호·사람 확인)은 팬 웹 전체에 걸쳐 있다 */
const FAN_WEB = ['apps/web/src'];
const SERVERS = [
  'services/ops-svc/src',
  'services/trust-svc/src',
  'services/trust-reassess/src',
  'services/analytics-ingest/src',
  'services/close-runner/src',
  'services/inv-ingest/src',
  'services/inv-forensics/src',
  'services/evidence-collector/src',
  'services/core-svc/src/modules/support',
];

interface Source {
  readonly file: string;
  readonly text: string;
}
/** 블록 주석과 줄 주석을 지운다. 주소의 '//'는 남긴다 */
const withoutComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}(,])\/\/.*$/gm, '$1');
const sourcesOf = (dirs: readonly string[]): Source[] =>
  dirs.flatMap((dir) =>
    readdirSync(join(REPO, dir), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.(ts|tsx|mjs|js|jsx)$/.test(e.name) && !/\.(test|spec)\./.test(e.name))
      .map((e) => join(e.parentPath, e.name))
      .filter((f) => !/[\\/](node_modules|dist|coverage)[\\/]/.test(f))
      .map((f) => ({ file: f.slice(REPO.length).replaceAll('\\', '/'), text: withoutComments(readFileSync(f, 'utf8')) })),
  );
const screens = sourcesOf(SCREENS);
const servers = sourcesOf(SERVERS);
const all = [...screens, ...servers];
/** 서버 코드가 글로 적은 바깥 호스트(배포 값으로 받지 않는 것) */
const EXTERNAL_HOSTS: readonly string[] = ['api.github.com', 'challenges.cloudflare.com'];
const fanWeb = sourcesOf(FAN_WEB);
const hits = (list: readonly Source[], re: RegExp) => list.flatMap((s) => s.text.split('\n').flatMap((l, i) => (re.test(l) ? [`${s.file}:${i + 1} ${l.trim().slice(0, 120)}`] : [])));

describe('코드 규칙', () => {
  test('SRC ⓪ 살펴본 파일이 화면·서버마다 실제로 있다(빈 목록을 통과로 보지 않는다)', () => {
    for (const dir of [...SCREENS, ...SERVERS]) expect(all.filter((s) => s.file.startsWith(`${dir}/`)).length, dir).toBeGreaterThan(0);
    // 규칙이 실제로 잡는지: 어긴 글을 넣으면 걸린다
    expect(hits([{ file: 'x', text: withoutComments("eval('1') // eval('주석')") }], /\beval\(/)).toHaveLength(1);
    expect(hits([{ file: 'x', text: withoutComments("// eval('주석')\n/* new Function('x') */") }], /\beval\(|new Function\(/)).toEqual([]);
  });

  test('SRC ① [ASVS v5.0.0-1.3.2] eval·new Function·문자열 타이머가 없다', () => {
    expect(hits(all, /\beval\s*\(|\bnew\s+Function\s*\(|\bset(Timeout|Interval)\s*\(\s*['"`]/)).toEqual([]);
  });

  test('SRC ② [ASVS v5.0.0-1.2.1] [ASVS v5.0.0-1.1.2] [ASVS v5.0.0-3.2.2] [ASVS v5.0.0-1.3.5] 화면은 HTML을 글로 넣는 길(innerHTML 계열·dangerouslySetInnerHTML)과 마크다운 해석기를 쓰지 않는다', () => {
    expect(hits(screens, /dangerouslySetInnerHTML|\.(inner|outer)HTML\b|insertAdjacentHTML|document\.write|createContextualFragment/)).toEqual([]);
    expect(hits(screens, /from\s+['"](marked|markdown-it|react-markdown|showdown|remark[\w-]*|rehype[\w-]*)['"]/)).toEqual([]);
  });

  test('SRC ③ [ASVS v5.0.0-1.2.9] 입력으로 정규식을 만들지 않는다(RegExp 생성자를 쓰지 않는다)', () => {
    expect(hits(all, /\bnew\s+RegExp\s*\(|(?<![\w.])RegExp\s*\(/)).toEqual([]);
  });

  test('SRC ④ [ASVS v5.0.0-1.3.7] 실행 중에 글을 템플릿으로 바꾸는 엔진을 쓰지 않는다', () => {
    expect(hits(all, /from\s+['"](ejs|handlebars|mustache|nunjucks|pug|eta|liquidjs|lodash(\/template)?|lodash\.template|vm|node:vm)['"]|_\.template\s*\(/)).toEqual([]);
  });

  test('SRC ⑤ [ASVS v5.0.0-1.3.10] 사용자 값을 서식 문자열로 쓰는 길(util.format·sprintf)이 없고, 값을 끼운 글을 서식으로 쓰며 인자를 함께 넘기는 로그가 없다', () => {
    expect(hits(all, /\b(util\.format|sprintf|vsprintf|formatWithOptions)\s*\(|import\s*\{[^}]*\bformat\b[^}]*\}\s*from\s*['"](node:)?util['"]/)).toEqual([]);
    expect(hits(servers, /\blog(ger)?\.(info|warn|error|debug)\(\s*`[^`]*\$\{[^`]*`\s*,/)).toEqual([]);
  });

  test('SRC ⑥ [ASVS v5.0.0-3.7.1] 브라우저 플러그인 요소(object·embed·applet)와 플래시·액티브엑스를 쓰지 않는다', () => {
    expect(fanWeb.length).toBeGreaterThan(100);
    expect(hits([...screens, ...fanWeb], /<(object|embed|applet)[\s>]|application\/x-(shockwave-flash|java-applet|silverlight)|ActiveXObject/)).toEqual([]);
  });

  test('SRC ⑦ [ASVS v5.0.0-11.3.1] [ASVS v5.0.0-11.3.2] 애플리케이션이 블록 암호와 RSA 암호화를 직접 부르지 않는다(저장 암호화는 KMS가 한다)', () => {
    expect(hits(all, /\bcreate(Cipher|Decipher)(iv)?\s*\(|\b(public|private)(Encrypt|Decrypt)\s*\(|RSA_PKCS1_PADDING|['"](aes-\d+-ecb|des(-[\w-]+)?|des-ede3?[\w-]*|rc4|bf-[\w-]+)['"]/i)).toEqual([]);
  });

  test('SRC ⑧ [ASVS v5.0.0-11.4.1] 약한 해시는 두 곳뿐이고 둘 다 보안에 쓰지 않는다: UUIDv5 만들기와 OpenTimestamps 증명 해석 [ASVS v5.0.0-11.2.3]', () => {
    expect(all.filter((s) => /createHash\(\s*['"](md5|sha1|md4|ripemd160)['"]/i.test(s.text)).map((s) => s.file).sort()).toEqual(['services/ops-svc/src/adapters/http-sale-reopen.ts', 'services/ops-svc/src/modules/audit/ots.ts']);
  });

  test('SRC ⑨ [ASVS v5.0.0-14.3.3] [ASVS v5.0.0-3.3.4] 관제·포렌식·문의 화면이 브라우저 저장소에 두는 것은 관제 화면 설정과 기기 식별값(D25-8 바3) 둘뿐이고 쿠키를 읽거나 쓰지 않는다', () => {
    expect(hits(screens, /\b(sessionStorage|indexedDB|caches\.open|document\.cookie|cookieStore)\b/)).toEqual([]);
    const storage = screens.filter((s) => /\blocalStorage\b/.test(s.text));
    // docs/frontend.md §3.12 표의 두 키다. 키를 바꾸거나 다른 키를 함께 쓰면 여기서 멈춘다
    const calls = (text: string) => [...text.matchAll(/\.(?:getItem|setItem|removeItem)\(\s*([^,)]+)/g)].map((m) => m[1]);
    expect(storage.map((s) => [s.file, /\bKEY\s*=\s*['"]([^'"]+)['"]/.exec(s.text)?.[1], [...new Set(calls(s.text))]]).sort()).toEqual([
      ['apps/console-host/src/shared/lib/device-id.ts', 'peaket.device', ['KEY']],
      ['apps/console-host/src/shared/lib/theme.ts', 'peaket.console.ui', ['KEY']],
    ]);
  });

  test('SRC ⑩ [ASVS v5.0.0-15.3.2] 서버가 밖을 부를 때는 리디렉션을 따르지 않는 공용 클라이언트를 쓰고, fetch를 바로 부르는 곳은 redirect를 끈다', () => {
    const direct = servers.filter((s) => /(?<![\w.#])(?:await\s+)?(?:globalThis\.)?fetch\s*\(/.test(s.text));
    expect(direct.filter((s) => !/redirect:\s*['"](manual|error)['"]/.test(s.text)).map((s) => s.file)).toEqual([]);
    expect(hits(servers, /from\s+['"](axios|got|node-fetch|request|superagent|needle|ky)['"]/)).toEqual([]);
    expect(readFileSync(join(REPO, 'packages/platform/src/http-client.ts'), 'utf8')).toMatch(/redirect:\s*'manual'/);
  });

  test('SRC ⑪ [ASVS v5.0.0-1.2.10] 표 파일(CSV)을 만드는 곳은 모두 수식으로 읽히는 첫 글자를 막는다', () => {
    const makers = servers.filter((s) => /\.join\(\s*['"],['"]\s*\)[\s\S]{0,400}(\\r\\n|\\n)/.test(s.text) && /csv/i.test(s.text));
    expect(makers.length).toBeGreaterThan(0);
    // 공용 칸 함수(compliance/domain/csv-cell.ts)를 쓰거나 스스로 첫 글자(= + - @)를 막는다
    expect(makers.filter((s) => !/csv-cell\.js|\bcsvCell \} from '[./]*compliance\/index\.js|\[=\+\\?-@/.test(s.text)).map((s) => s.file)).toEqual([]);
    expect(all.find((s) => s.file.endsWith('compliance/domain/csv-cell.ts'))!.text).toMatch(/\[=\+\\?-@/);
  });

  test('SRC ⑫ [ASVS v5.0.0-3.5.5] 팬 웹과 관제·포렌식 화면은 다른 창의 메시지를 받는 수신기를 두지 않는다(Worker와 주고받는 것은 창 메시지가 아니다)', () => {
    expect(hits([...screens, ...fanWeb], /\bwindow\.(addEventListener\(\s*['"]message['"]|onmessage\b)/)).toEqual([]);
  });

  test('SRC ⑬ [ASVS v5.0.0-14.2.3] [ASVS v5.0.0-3.6.1] 관제·포렌식·문의 화면은 다른 출처의 스크립트·스타일과 외부 분석 도구를 싣지 않는다', () => {
    expect(hits(screens, /googletagmanager|google-analytics|\bgtag\(|mixpanel|amplitude|hotjar|segment\.(com|io)|fullstory|clarity\.ms/i)).toEqual([]);
    expect(hits(screens, /<(script|link)\b[^>]*\b(src|href)=["'{`]*https?:/)).toEqual([]);
    for (const page of ['apps/forensics/index.html', 'apps/forensics/operating.html']) expect(readFileSync(join(REPO, page), 'utf8'), page).not.toMatch(/\b(src|href)=["']https?:/);
  });

  test('SRC ⑭ [ASVS v5.0.0-11.2.1] 암호 계산은 Node 내장 crypto와 AWS KMS만 쓴다(다른 암호 라이브러리를 들이지 않는다)', () => {
    expect(hits(servers, /from\s+['"](crypto-js|node-forge|jsrsasign|tweetnacl|elliptic|sjcl|hash-wasm|sha\.js|js-sha\w+|@noble\/[\w/.-]+|bcryptjs)['"]/)).toEqual([]);
    expect(servers.some((s) => /from\s+['"]node:crypto['"]/.test(s.text))).toBe(true);
  });

  test('SRC ⑮ B-T19 ⑤ 홀드·결제 경로(purchase-svc·payment-svc)는 trust-svc의 위험 점수를 부르지 않는다', () => {
    const paths = sourcesOf(['services/purchase-svc/src', 'services/payment-svc/src']);
    expect(paths.length).toBeGreaterThan(100);
    expect(hits(paths, /\bScoreRisk\b|\bscoreRisk\b|TrustRiskService/)).toEqual([]);
  });

  test('SRC ⑯ C-T73 ⑥ 승인 업무를 여럿 한 번에 승인하는 경로도, 화면에서 승인을 되풀이해 부르는 코드도 없다', () => {
    const paths = [...readFileSync(join(REPO, 'docs/api/openapi.yaml'), 'utf8').matchAll(/^ {2}(\/v1\/ops\/approval-requests\S*):/gm)].map((m) => m[1]);
    expect(paths.sort()).toEqual([
      '/v1/ops/approval-requests',
      '/v1/ops/approval-requests/{approvalId}',
      '/v1/ops/approval-requests/{approvalId}/approvals',
      '/v1/ops/approval-requests/{approvalId}/rejections',
      '/v1/ops/approval-requests/{approvalId}/withdrawals',
    ]);
    const callers = screens.filter((s) => /createOpsApprovalRequestApproval\(/.test(s.text));
    expect(callers.length).toBeGreaterThan(0);
    expect(callers.filter((s) => /(\.map\(|\.forEach\(|for\s*\([^)]*\bof\b)[^;]{0,400}createOpsApprovalRequestApproval\(/.test(s.text)).map((s) => s.file)).toEqual([]);
    expect(hits(screens, /일괄 승인|모두 승인(하기|합니다|<)|선택한 [^<'"]*승인/)).toEqual([]);
  });

  test('SRC ⑰ C-T45 ④ 서비스 그래프 지표를 읽는 경보 규칙과 자동 제어 입력이 없다(지도는 사람이 보는 그림일 뿐이다)', () => {
    const rules = ['alerts', 'rules'].flatMap((d) => readdirSync(join(REPO, 'deploy/platform/observability', d)).map((f) => ({ file: `${d}/${f}`, text: readFileSync(join(REPO, 'deploy/platform/observability', d, f), 'utf8').replace(/^\s*#.*$/gm, '') })));
    expect(rules.length).toBeGreaterThan(15);
    expect(hits([...rules, ...sourcesOf(['services/admission-ctrl/src', 'services/ops-svc/src'])], /traces_service_graph|traces_spanmetrics/)).toEqual([]);
  });

  test('SRC ⑱ [ASVS v5.0.0-15.3.5] 타입 검사는 strict이고, 비교는 엄격 비교(===)만 쓴다(null 확인만 예외)', () => {
    expect(JSON.parse(readFileSync(join(REPO, 'packages/config/tsconfig/base.json'), 'utf8')).compilerOptions.strict).toBe(true);
    // 글(SQL·PromQL·Lua) 안의 ==는 다른 언어다: 따옴표 안의 글을 지우고 본다
    const code = all.map((s) => ({ file: s.file, text: s.text.replace(/`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''") }));
    expect(hits(code, /[^=!<>]==[^=]|!=[^=]/).filter((h) => !/[!=]= ?null\b/.test(h))).toEqual([]);
  });

  test('SRC ⑲ [ASVS v5.0.0-13.2.4] 서버 코드에 적힌 바깥 호스트는 정한 목록뿐이다. 나머지 주소는 배포 값에서만 온다', () => {
    const hosts = new Set(servers.flatMap((s) => [...s.text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]!.toLowerCase())));
    const outside = [...hosts].filter((h) => !/^(127\.0\.0\.1|localhost|[\w-]+)$|\.(invalid|local|example|svc)$/.test(h) || /\.com$|\.org$|\.kr$|\.net$/.test(h));
    // GitHub는 CI 신호 읽기, Cloudflare는 사람 확인 결과의 서버 검증이다
    expect(outside.sort()).toEqual(EXTERNAL_HOSTS);
  });

  test('SRC ⑳ [ASVS v5.0.0-13.2.5] 경보·CS 건·법정 요청을 받는 코드는 받은 주소를 부르지 않는다(밖을 부르는 어댑터는 둘뿐이고 주소는 배포 값에서 온다)', () => {
    const intake = sourcesOf(['services/ops-svc/src/modules/alerts', 'services/ops-svc/src/modules/cases', 'services/ops-svc/src/modules/compliance']);
    expect(intake.length).toBeGreaterThan(20);
    expect(hits(intake, /(?<![\w.#])fetch\s*\(|https?\.(get|request)\(|undici/)).toEqual([]);
    const clients = intake.filter((s) => /createExternalHttpClient\(/.test(s.text));
    expect(clients.map((s) => s.file.split('/').at(-1)).sort()).toEqual(['clickhouse-authority-access-logs.ts', 'http-alertmanager-source.ts']);
    for (const c of clients) expect(c.text, c.file).toMatch(/createExternalHttpClient\(\{[^}]*baseUrl: o\.baseUrl/);
  });

  test('SRC ㉑ [ASVS v5.0.0-3.5.3] 분석 리포트의 길은 읽기(GET)뿐이고 만드는 작업을 부르지 않으며, 결정 기록의 쓰기는 POST와 PATCH다', () => {
    const text = (p: string) => servers.find((s) => s.file === p)!.text;
    const methods = (p: string) => [...text(p).matchAll(/@(Get|Post|Put|Patch|Delete|All)\(/g)].map((m) => m[1]);
    const reports = 'services/ops-svc/src/modules/reports/inbound/ops-reports.controller.ts';
    expect(new Set(methods(reports))).toEqual(new Set(['Get']));
    expect(text(reports)).not.toMatch(/Generate/);
    expect(methods('services/ops-svc/src/modules/decisions/inbound/ops-decisions.controller.ts')).toEqual(['Get', 'Post', 'Get', 'Patch']);
  });

  test('SRC ㉒ [ASVS v5.0.0-1.1.1] 적재 작업자는 Kafka 값을 스키마 해독기로 한 번만 풀고, 푼 글을 다시 해독하지 않는다', () => {
    const ingest = sourcesOf(['services/analytics-ingest/src']);
    expect(hits(ingest, /reader\.decode\(/)).toHaveLength(1);
    const again = hits(ingest, /decodeURI|unescape\(|Buffer\.from\([^)]*'base64|JSON\.parse\(/)
      // 가명 키 설정(환경 값)과 ClickHouse 답 읽기는 사건 값이 아니다
      .filter((h) => !/FORMAT JSON|pseudonym\.ts:\d+ const key = raw/.test(h));
    expect(again).toEqual([]);
  });

  test('SRC ㉓ [ASVS v5.0.0-15.2.3] 운영 dbt가 싣는 고정 자료는 정본 §5.3의 차원 다섯뿐이다(합성 정답 표가 없다)', () => {
    expect(readdirSync(join(REPO, 'data/seeds')).sort()).toEqual(['dim_assignment.csv', 'dim_bot_class.csv', 'dim_pay_method.csv', 'dim_pg.csv', 'dim_result.csv']);
    const models = readdirSync(join(REPO, 'data/models'), { recursive: true }).map(String);
    expect(models.filter((f) => /synthetic|answer|fixture|sample_truth/i.test(f))).toEqual([]);
  });

  test('SRC ㉔ [ASVS v5.0.0-11.5.1] 조사·증거 코드는 추측되면 안 되는 비밀 주소를 만들지 않고, ID는 암호용 난수로만 만든다', () => {
    const forensic = sourcesOf(['services/ops-svc/src/modules/investigations', 'services/inv-ingest/src', 'services/inv-forensics/src']);
    expect(forensic.length).toBeGreaterThan(20);
    expect(hits(forensic, /getSignedUrl|presign|s3-request-presigner|Math\.random\(/i)).toEqual([]);
    expect(hits(forensic, /randomUUID\(\)|uuidv7\(/).length).toBeGreaterThan(3);
  });

  test('SRC ㉕ [ASVS v5.0.0-1.2.3] [ASVS v5.0.0-1.3.6] 리포트·결정·마감 코드는 JSON을 손으로 이어 붙이지 않고, 부르는 주소는 설정에서만 받는다', () => {
    const list = sourcesOf(['services/ops-svc/src/modules/reports', 'services/ops-svc/src/modules/decisions', 'services/close-runner/src']);
    expect(hits(list, /[`'"]\s*[{[]\s*\\?"\w+\\?"\s*:/)).toEqual([]);
    expect(hits(list, /JSON\.stringify\(/).length).toBeGreaterThan(0);
    const outgoing = hits(list, /baseUrl:|new S3Client|(?<![\w.#])fetch\(/);
    expect(outgoing.length).toBeGreaterThan(2);
    // 요청에서 온 값(params·body·query·input)이 주소가 되는 곳이 없다
    expect(outgoing.filter((h) => /(params|body|query|input|headers)\./.test(h))).toEqual([]);
  });

  test('SRC ㉖ [ASVS v5.0.0-3.6.1] 사람 확인(Turnstile) 스크립트는 Cloudflare가 정한 주소 그대로 사람 확인 부품에서만 싣는다. 우리 서버로 옮기거나 다른 화면에서 싣지 않는다', () => {
    const web = sourcesOf(['apps/web/src', 'apps/web/queue-room/src', 'apps/partner/src', 'apps/console-host/src', 'apps/forensics/src', 'apps/scanner/src']);
    const lines = hits(web, /turnstile\/v0|turnstile[\w./-]*\.js/i);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.filter((h) => !h.includes('https://challenges.cloudflare.com/turnstile/v0/api.js'))).toEqual([]);
    expect(lines.filter((h) => !/human-check/.test(h.split(':')[0]!))).toEqual([]);
  });
});
