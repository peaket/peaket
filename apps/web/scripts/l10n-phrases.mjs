#!/usr/bin/env node
// 화면 코드에서 번역할 한국어 문구를 뽑고, 문구집(src/shared/i18n/phrases/*.json)과 맞는지 본다(NFR-024, ADR-0461).
// 열쇠 모양은 src/shared/i18n/phrase.ts와 같다: 값이 들어갈 자리는 {0}·{1}…, 글 사이에 낀 요소는 <0/>·<1/>….
// 쓰는 법: node scripts/l10n-phrases.mjs --check        빠진 열쇠·자리 어긋남이 있으면 exit 1
//         node scripts/l10n-phrases.mjs --missing <파일> 세 언어 가운데 하나라도 빠진 열쇠를 JSON 배열로 쓴다
//         node scripts/l10n-phrases.mjs --prune          화면에서 사라진 열쇠를 문구집에서 지운다
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(WEB, '..', '..');
const PHRASES = join(WEB, 'src', 'shared', 'i18n', 'phrases');
export const LANGS = ['en', 'ja', 'zh'];

const SOURCES = [join(WEB, 'src'), join(ROOT, 'packages', 'ds', 'src', 'components')];
/**
 * 번역하지 않는 곳: 한국어만 내는 화면(스태프, docs/frontend.md §5.12 '범위'), 정책 문서 원문(한국어본이 효력을 가진다),
 * 개발 미리보기와 목업 자료, 서버 처리기(화면 글이 아니다), 관제·파트너·스캐너 부품.
 */
const SKIP =
  /[\\/](preview|gen|mocks?|workers|security|routing|server|i18n|poc|_pages[\\/]staff-[a-z]+|features[\\/]staff-[a-z]+|entities[\\/](staff-assignment|policy-doc|performance|venue|artist|production[\\/]data))[\\/]|\.(test|stories|d)\.|Preview\.tsx$|[\\/](preview|fixtures?|mock[a-z-]*|screens\.[a-z]+)\.tsx?$/;
const DS_ONLY = new Set(
  'AppealForm Badge Button Card Carousel Checkbox Chip ConsentCheckbox Countdown Dialog EmptyState ErrorState Field FormErrorSummary IconButton ImageUploader Link ListItem MediaUploader NoticeBanner NotifyPermissionSheet OTPField PaymentWidgetFrame PhoneField PriceTierLegend ProgressBar QueuePanel RadioGroup Rating RefundQuote ReportDialog RotatingQR RoundPicker SearchField SeatFillPanel SeatStatusBadge Select ShuffleProofPanel Skeleton SkipLink Stepper Tabs TextArea TextField Toast Toggle TransferOfferCard VisuallyHidden WebShell AccountLinkPrompt BankAccountForm DeviceSessionList MergeSummary DangerConfirm'.split(' '),
);
const KOREAN = /[가-힣]/;
/** 화면 글이 아닌 한국어: 오류 던지기·기록·미리보기 상태 이름 견주기 */
const NOT_UI_CALL = /^(console\.|assert|matchMedia|setAttribute)/;

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.name === 'node_modules' || SKIP.test(p + (e.isDirectory() ? sep : ''))) continue;
    if (e.isDirectory()) {
      if (dir.endsWith(`ds${sep}src${sep}components`) && !DS_ONLY.has(e.name)) continue;
      yield* files(p);
    } else if (/\.tsx?$/.test(e.name)) yield p;
  }
}

const ENTITIES = { apos: "'", quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', rarr: '→' };
/** JSX 글의 문자 참조를 푼다(TypeScript는 적힌 그대로 준다) */
const decode = (s) => s.replace(/&([a-z]+);/g, (whole, name) => ENTITIES[name] ?? whole);
const squash = (s) => s.replace(/\s+/g, ' ').trim();
/** 숫자 덩어리를 자리로(phrase.ts의 NUMBER와 같다). 이미 있는 자리 번호와 겹치지 않게 처음부터 다시 매긴다 */
function slotNumbers(key) {
  let n = 0;
  return key.replace(/<\d+\/>|\{\d+\}|\d+(?:[.,:/]\d+)*/g, (m) => (m.startsWith('<') ? m : `{${n++}}`));
}

/** 파일 하나의 열쇠를 found(열쇠 → 처음 나온 파일)에 더한다 */
function collect(ts, file, found) {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const add = (raw) => {
    const key = slotNumbers(squash(raw));
    const words = key.replace(/<\d+\/>|\{\d+\}/g, '');
    if (KOREAN.test(words) && !found.has(key)) found.set(key, relative(ROOT, file).split(sep).join('/'));
  };
  const templateText = (n) => n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('');

  /** 글과 요소가 섞인 자식 전체의 틀. 값 자리({식})는 숫자·이름 자리로 본다 */
  const childrenKey = (children) => {
    let slots = 0;
    let values = 0;
    let text = '';
    let mixed = false;
    for (const c of children) {
      if (ts.isJsxText(c)) {
        // JSX는 줄이 바뀌는 자리의 공백을 지운다
        const t = decode(c.text).replace(/^\s*\n\s*|\s*\n\s*$/g, '').replace(/\s*\n\s*/g, ' ');
        text += t;
      } else if (ts.isJsxExpression(c)) {
        const e = c.expression;
        if (!e) continue;
        if (ts.isStringLiteralLike(e)) text += e.text;
        else if (ts.isTemplateExpression(e)) text += e.head.text + e.templateSpans.map((s) => `{${values++}}${s.literal.text}`).join('');
        else if (hasElement(e)) return undefined; // 조건마다 모양이 달라 틀을 하나로 정할 수 없다. 조각으로만 찾는다
        else text += `{${values++}}`;
      } else {
        text += `<${slots++}/>`;
        mixed = true;
      }
    }
    return mixed || values > 0 ? text : undefined;
  };
  const hasElement = (n) => {
    let yes = false;
    const walk = (x) => {
      if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x)) yes = true;
      else if (!yes) ts.forEachChild(x, walk);
    };
    walk(n);
    return yes;
  };

  const visit = (n) => {
    if (ts.isThrowStatement(n) || ts.isImportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (ts.isCallExpression(n) && NOT_UI_CALL.test(n.expression.getText(src))) return;
    if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText(src))) return;
    if (ts.isBinaryExpression(n) && /^(===|!==)$/.test(n.operatorToken.getText(src)) && [n.left, n.right].some((x) => ts.isStringLiteralLike(x))) return;
    if (ts.isCaseClause(n)) return void n.statements.forEach(visit);
    if (ts.isJsxText(n)) {
      // 문장 전체의 틀을 찾은 글은 조각으로 또 넣지 않는다(조각만 옮기면 어순이 깨진다)
      if (childrenKey(n.parent.children) === undefined) add(decode(n.text));
    }
    else if (ts.isStringLiteralLike(n)) add(n.text);
    else if (ts.isTemplateExpression(n)) add(templateText(n));
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      const key = childrenKey(n.children);
      if (key) add(key);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
}

/** 화면 코드에 있는 열쇠 → 처음 나온 파일 */
export function extractPhrases() {
  // 구문 나무를 읽는 TypeScript 6(JS API)은 packages/config가 린트용으로 갖고 있다. 앱의 TypeScript 7에는 이 API가 없다
  const ts = createRequire(join(ROOT, 'packages', 'config', 'package.json'))('typescript');
  const found = new Map();
  for (const dir of SOURCES) for (const f of files(dir)) collect(ts, f, found);
  // 정책 문서는 본문을 번역하지 않지만 문서 이름은 고르기 칸과 제목에 나온다
  const docs = join(WEB, 'src', 'entities', 'policy-doc', 'model.ts');
  for (const [, title] of readFileSync(docs, 'utf8').matchAll(/^ {4}title: '([^']+)'/gm)) if (!found.has(title)) found.set(title, relative(ROOT, docs).split(sep).join('/'));
  return found;
}

export const readPhrases = (lang) => JSON.parse(readFileSync(join(PHRASES, `${lang}.json`), 'utf8'));
const slotsOf = (s) => [...new Set(s.match(/\{\d+\}|<\d+\/>/g) ?? [])].sort().join(' ');

/** 빠진 열쇠와 자리가 어긋난 번역 */
export function checkPhrases(found = extractPhrases()) {
  const problems = [];
  for (const lang of LANGS) {
    const phrases = readPhrases(lang);
    for (const [key, file] of found) if (!phrases[key]) problems.push({ lang, key, file, why: 'missing' });
    for (const [key, text] of Object.entries(phrases)) if (slotsOf(key) !== slotsOf(text)) problems.push({ lang, key, file: found.get(key) ?? '-', why: 'slots' });
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, out] = process.argv.slice(2);
  const found = extractPhrases();
  if (mode === '--prune') {
    for (const lang of LANGS) {
      const kept = Object.fromEntries(Object.entries(readPhrases(lang)).filter(([k]) => found.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
      writeFileSync(join(PHRASES, `${lang}.json`), `${JSON.stringify(kept, null, 1)}\n`);
    }
  }
  const problems = checkPhrases(found);
  if (mode === '--missing') writeFileSync(out, JSON.stringify([...new Set(problems.map((p) => p.key))], null, 1));
  console.log(`화면 문구 ${found.size}개 · 문제 ${problems.length}개`);
  for (const p of problems.slice(0, 20)) console.log(`  ${p.lang} ${p.why} ${p.file}: ${p.key}`);
  if (mode === '--check' && problems.length > 0) process.exit(1);
}
