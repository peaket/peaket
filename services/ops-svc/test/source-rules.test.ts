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

  test('SRC ⑨ [ASVS v5.0.0-14.3.3] [ASVS v5.0.0-3.3.4] 관제·포렌식·문의 화면이 브라우저 저장소에 두는 것은 관제 화면 설정 하나뿐이고 쿠키를 읽거나 쓰지 않는다', () => {
    expect(hits(screens, /\b(sessionStorage|indexedDB|caches\.open|document\.cookie|cookieStore)\b/)).toEqual([]);
    const storage = screens.filter((s) => /\blocalStorage\b/.test(s.text));
    expect(storage.map((s) => s.file)).toEqual(['apps/console-host/src/shared/lib/theme.ts']);
    expect(storage[0]!.text).toMatch(/KEY\s*=\s*['"]peaket\.console\.ui['"]/);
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
    expect(makers.filter((s) => !/csv-cell\.js|\[=\+\\?-@/.test(s.text)).map((s) => s.file)).toEqual([]);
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
});
