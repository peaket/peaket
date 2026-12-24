// 하이브리드 대기 안내가 화면 자리마다 같은 글인지 본다(FR-003, POL-004, 소유자 결정 2026-12-16 D16-1,
// 계획 docs/review/plans/OWNER-sort-notice-2026-12-16.md '글(정본)'과 시험 3·4).
// 대기실(따로 된 앱)과 파트너 콘솔은 팬 웹의 원천 파일을 가져오지 않고 글을 따로 적어, 여기서 한 번에 묶는다.
// 앱 안이 아니라 tools/ci에 둔다: 한 앱만 바뀐 푸시에서는 다른 앱의 시험이 돌지 않지만(turbo --affected), 이 폴더의 시험은 늘 돈다.
// 실행: node --test tools/ci/sort-notice-shared.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const ROOT = new URL('../../', import.meta.url);
const WEB_SRC = new URL('apps/web/src/', ROOT);

// 화면 원본의 '@/' 별칭과 확장자 없는 상대 가져오기를 .ts로 푼다(고객센터 글이 '@/entities/performance'를 가져온다)
registerHooks({
  resolve(spec, ctx, next) {
    const base = spec.startsWith('@/') ? new URL(spec.slice(2), WEB_SRC) : /^\.\.?\//.test(spec) && ctx.parentURL ? new URL(spec, ctx.parentURL) : null;
    const found = base && ['.ts', '/index.ts'].map((ext) => new URL(base.href + ext)).find((u) => existsSync(u));
    return next(found ? found.href : spec, ctx);
  },
});

// 기대 글은 계획의 '글(정본)'을 옮겨 적었다. 구현에서 가져오지 않는다
const PARAGRAPHS = [
  'PEAKET은 하이브리드 대기 방식을 운영합니다. 오픈 전 대기열과 오픈 후 대기열 방식 두 가지를 사용합니다.',
  '오픈 전: 대기실에 입장하실 수 있습니다. 대기실에 입장한 인원은 예매 오픈 시 우선적으로 대기열에 입장할 수 있는 순번이 부여됩니다. 대기실 안에서는 순번이 랜덤으로 부여됩니다. 일찍 들어와도 유리하지 않습니다.',
  '오픈 후: 대기실 인원이 대기열에 먼저 입장한 후 선착순으로 대기열에 입장하실 수 있습니다.',
];
const ONE_LINE = PARAGRAPHS.join(' ');

test('FR-003 SORT-HYBRID ⑤ 대기실·고객센터·판매 조건·공연 등록 위저드의 하이브리드 글이 원천과 같다', async () => {
  const load = (path) => import(new URL(path, ROOT).href);
  const { SORT_NOTICE, sortNoticeText } = await load('apps/web/src/shared/config/sort-notice.ts');
  const { ORDERING_TEXT } = await load('apps/web/queue-room/src/copy.ts');
  const { FAQ_ITEMS } = await load('apps/web/src/_pages/help/model/faq.ts');
  const { POLICY_DOCS } = await load('apps/web/src/entities/policy-doc/model.ts');
  const { queueModes } = await load('apps/partner/src/_pages/event-wizard/model/fixtures.ts');

  const saleTerms = POLICY_DOCS.find((d) => d.slug === 'sale-terms').sections.find((s) => s.id === 'st-1').blocks;
  const hybridHead = saleTerms.findIndex((b) => b.kind === 'h3' && b.text === '하이브리드');
  assert.ok(hybridHead >= 0, "판매 조건에 '하이브리드' 제목이 없다");

  // 한 번에 견줘 어긋난 자리가 모두 보이게 한다
  assert.deepEqual(
    {
      원천: sortNoticeText(SORT_NOTICE.HYBRID),
      대기실: ORDERING_TEXT.HYBRID.body,
      고객센터: FAQ_ITEMS.find((i) => i.id === 'faq-q1').defs.filter((d) => d.term === '하이브리드 공연'),
      '판매 조건': saleTerms[hybridHead + 1],
      위저드: queueModes.filter((m) => m.value === 'HYBRID').map((m) => m.preview),
    },
    {
      원천: ONE_LINE,
      대기실: PARAGRAPHS,
      고객센터: [{ term: '하이브리드 공연', desc: ONE_LINE }],
      '판매 조건': { kind: 'p', text: ONE_LINE },
      위저드: [ONE_LINE],
    },
  );
});

test('POL-004 사전 셔플·선착순 고지는 공연 상세·결제 직전·대기실·판매 조건에서 정본 문구와 같고, 셔플에는 선착순이라는 말이 없다', async () => {
  const load = (path) => import(new URL(path, ROOT).href);
  const { SORT_NOTICE } = await load('apps/web/src/shared/config/sort-notice.ts');
  const { ORDERING_TEXT } = await load('apps/web/queue-room/src/copy.ts');
  const { POLICY_DOCS } = await load('apps/web/src/entities/policy-doc/model.ts');
  const row = readFileSync(new URL('docs/planning/03-policies-glossary.md', ROOT), 'utf8').split('\n').find((l) => l.startsWith('| POL-004 |'));
  const canon = (re) => {
    const m = re.exec(row);
    assert.ok(m, `정본 POL-004에서 ${re}를 찾지 못했다`);
    return m[1].replace(/\.$/, '');
  };
  const shuffle = canon(/사전 셔플 공연 문구는 "([^"]+)"/);
  const fifo = `${canon(/동시 도착 구간 배치 규칙을 밝힌다\(예시: "([^"]+)"/)}. ${canon(/"(오픈 직후 약 20초 안에[^"]+)"/)}`;
  const terms = POLICY_DOCS.find((d) => d.slug === 'sale-terms').sections.find((s) => s.id === 'st-1').blocks;
  const under = (title) => terms[terms.findIndex((b) => b.kind === 'h3' && b.text === title) + 1].text;
  for (const [mode, title, want] of [['PREQUEUE_SHUFFLE', '사전 셔플', shuffle], ['FIFO', '선착순', fifo]]) {
    const places = { 원천: SORT_NOTICE[mode].body, 대기실: ORDERING_TEXT[mode].body.map((x) => x.replace(/\.$/, '')).join('. '), '판매 조건': under(title) };
    for (const [place, text] of Object.entries(places)) assert.equal(text.replace(/\.$/, ''), want, `${title} ${place}`);
  }
  assert.doesNotMatch(shuffle + SORT_NOTICE.PREQUEUE_SHUFFLE.title, /선착순/);
});

/** 옛 하이브리드 글: 두 말이 한 글로 이어진 것. 사이에 글 조각의 경계(따옴표·쉼표·줄바꿈)가 끼어도 본다 */
const OLD_HYBRID = /오픈 시각에 무작위로 순번을 받습니다[^]{0,80}?그 뒤에 도착 순으로 섭니다/;
/** 위저드의 사전 셔플 미리보기. 두 말이 함께 있지만 하이브리드 글이 아니라 바꾸지 않는다 */
const WIZARD = 'apps/partner/src/_pages/event-wizard/model/fixtures.ts';
const WIZARD_SHUFFLE = "'오픈 전에 들어온 분은 오픈 시각에 무작위로 순번을 받습니다. 오픈 후에 오신 분은 그 뒤에 도착 순으로 섭니다.'";

/** apps/ 아래 화면 원본. 시험 파일·번역 문구집·설치물·빌드 결과는 뺀다 */
function screenSources(dir = 'apps/') {
  return readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}${e.name}`;
    if (e.isDirectory()) return /^(node_modules|dist(-.*)?|\..*|test|test-int|phrases)$/.test(e.name) ? [] : screenSources(`${path}/`);
    return /\.([cm]?[jt]sx?|json|html)$/.test(e.name) && !/\.test\.[a-z]+$/.test(e.name) ? [path] : [];
  });
}

test('FR-003 SORT-HYBRID ⑥ 화면 원본에 옛 하이브리드 글이 남지 않는다', () => {
  // 찾는 말이 옛 글은 잡고 사전 셔플 글은 잡지 않는지 먼저 본다
  assert.match('오픈 전에 들어온 분은 오픈 시각에 무작위로 순번을 받습니다. 일찍 들어와도 유리하지 않습니다. 오픈 후에 오신 분은 그 뒤에 도착 순으로 섭니다.', OLD_HYBRID);
  assert.doesNotMatch('오픈 전에 들어온 분은 오픈 시각에 무작위로 순번을 받습니다. 일찍 들어와도 유리하지 않습니다. 오픈 후에 오신 분은 대기실 참가자 모두의 뒤에 도착 순으로 섭니다.', OLD_HYBRID);

  const files = screenSources();
  // 글이 있는 자리를 정말 훑었는지 본다(0개를 훑고 통과하지 않게)
  for (const f of ['apps/web/src/shared/config/sort-notice.ts', 'apps/web/queue-room/src/copy.ts', 'apps/web/src/_pages/help/model/faq.ts', 'apps/web/src/entities/policy-doc/model.ts', WIZARD]) {
    assert.ok(files.includes(f), `${f}을 훑지 못했다`);
  }
  const left = files.filter((f) => {
    const source = readFileSync(new URL(f, ROOT), 'utf8');
    return OLD_HYBRID.test(f === WIZARD ? source.replace(WIZARD_SHUFFLE, '') : source);
  });
  assert.deepEqual(left, []);
});
