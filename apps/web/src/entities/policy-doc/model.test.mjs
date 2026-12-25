// LCH-180·LCH-185 약관·처리방침 본문 검사(docs/security/data-classification.md, POL-027, POL-046).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { POLICY_DOCS, getPolicyDoc } from './model.ts';

const doc = (slug) => POLICY_DOCS.find((d) => d.slug === slug);
const text = (d) => JSON.stringify(d);

test('LCH-180 처리방침은 목적·파기·위탁·권리·자동화 결정·쿠키·책임자·국외 이전·가명정보·부정 예매 조사를 담는다', () => {
  const p = doc('privacy');
  assert.ok(p);
  assert.deepEqual(p.sections.map((s) => s.id), ['pp-1', 'pp-2', 'pp-3', 'pp-4', 'pp-5', 'pp-6', 'pp-7', 'pp-8', 'pp-9', 'pp-10', 'pp-11', 'pp-12', 'pp-13']);
  for (const phrase of ['처리 목적', '파기', '위탁', '정보주체의 권리', '자동화된 결정', '쿠키', '개인정보 보호책임자', '국외 이전', '가명정보', '부정 예매 조사', '제3자 제공', '안전성 확보 조치', '만 14세 미만']) {
    assert.ok(text(p).includes(phrase), phrase);
  }
  assert.ok(text(p).includes('__Host-peaket_fv'));
  assert.ok(text(p).includes('일본(도쿄)'));
  assert.ok(text(p).includes('전액 환급') === false, '처리방침에는 약관 환급 문구를 넣지 않는다');
});

// 기대값의 근거: ADR-0472 결정 3, docs/security/data-classification.md '국외 이전 목록' 국-07 행
test('LCH-180 국-07 ① 처리방침 국외 이전 표의 오류 도구 줄은 이전 항목·미국(아이오와)·Sentry 운영사·목적·30일 보관을 적는다', () => {
  const tables = doc('privacy').sections.flatMap((s) => s.blocks).filter((b) => b.kind === 'table' && b.head.includes('이전 항목'));
  const found = tables.flatMap((t) => t.rows.filter((r) => r[0] === '국-07').map((r) => ({ head: t.head, row: r })));
  assert.equal(found.length, 1, '국-07 줄은 처리방침에 하나다');
  const [{ head, row }] = found;
  assert.deepEqual(head, ['지점', '이전 항목', '나라(리전)', '받는 자', '목적', '보유 기간']);
  assert.deepEqual(row, [
    '국-07',
    '오류 종류·스택 트레이스·화면 경로·브라우저/OS 판·릴리스(이용자 가명과 추적 번호는 빼고 보냄. 오류 글에 이름이나 주소가 섞이면 함께 갈 수 있음)',
    '미국(아이오와)',
    'Functional Software, Inc.(Sentry)',
    '오류 수집과 수정',
    '30일',
  ]);
});

// '독일'은 국-08(Cloudflare)의 실제 이전 나라라 금지하지 않는다
test('LCH-180 국-07 ② 처리방침 어디에도 옛 오류 도구 저장 위치(프랑크푸르트)와 정하지 않은 보관 기간(판정 때 정함)이 없다', () => {
  const body = text(doc('privacy'));
  const left = ['프랑크푸르트', '판정 때 정함'].filter((phrase) => body.includes(phrase));
  assert.deepEqual(left, []);
});

// 정본 목록에 제5호(동등성 인정)를 근거로 쓰는 줄이 없다(ADR-0472 결정 2)
test('LCH-180 국-07 ③ 처리방침 국외 이전 절은 제3호만 근거로 적고 어디에도 동등성 인정을 적지 않는다', () => {
  const p = doc('privacy');
  const first = p.sections.find((s) => s.id === 'pp-8').blocks[0];
  assert.equal(first.kind, 'p');
  assert.ok(first.text.includes('제28조의8 제1항 제3호(계약 이행에 필요한 처리위탁·보관)'), first.text);
  assert.ok(!first.text.includes('제5호'), first.text);
  assert.ok(!text(p).includes('동등성 인정'), '처리방침에 동등성 인정이 남아 있다');
});

// 기대값의 근거: docs/security/data-classification.md '수탁자 목록'(Sentry 운영사는 확정된 수탁자다)
test('LCH-180 국-07 ④ 처리방침 수탁자 표는 Sentry 운영사를 싣고 오류 수집을 확정 전 수탁자로 적지 않는다', () => {
  const { blocks } = doc('privacy').sections.find((s) => s.id === 'pp-3');
  const table = blocks.find((b) => b.kind === 'table');
  assert.deepEqual(table.head, ['수탁자', '위탁 업무']);
  const paragraphs = blocks.filter((b) => b.kind === 'p').map((b) => b.text).join('\n');
  assert.deepEqual(
    {
      rows: table.rows.filter((r) => r.join(' ').includes('Sentry')),
      pendingWithoutSentry: paragraphs.includes('아직 계약·도입이 끝나지 않은 본인확인기관·알림 발송 대행 수탁자는'),
      mentionsErrorCollector: paragraphs.includes('오류 수집'),
    },
    {
      rows: [['Functional Software, Inc.(Sentry)', '오류 수집과 수정(국외 처리 위탁)']],
      pendingWithoutSentry: true,
      mentionsErrorCollector: false,
    },
  );
});

test('LCH-185 약관은 정렬·취소 공제·양도·금지행위·중개자 고지·분쟁·부정 예매 취소를 담는다', () => {
  const t = doc('terms');
  assert.ok(t);
  for (const phrase of ['정렬 방식', '1인 1순번', '매수 한도', '취소 시점별 공제율', '양도', '금지행위', '통신판매중개자', '분쟁 해결', '부정 예매 취소', '전액 환급', '14일']) {
    assert.ok(text(t).includes(phrase), phrase);
  }
  assert.ok(t.sections.some((s) => s.id === 'tm-10'));
});

// 기대값의 근거: 개인정보 보호법 제28조의8 제2항·제30조 제1항, 같은 법 시행령 제31조 제1항·제41조 제4항·제44조의3 제5항(2026-12-24 자체 법률 평가, docs/review/plans/LEGAL-review-2026-12-24.md)
test('LCH-180 LG-01 처리방침은 법이 정한 제3자 제공·안전성 확보 조치·국외 이전 시기와 방법·요구 처리 기한을 적는다', () => {
  const section = (id) => doc('privacy').sections.find((s) => s.id === id);
  const provided = section('pp-11').blocks.find((b) => b.kind === 'table');
  assert.deepEqual(provided.head, ['받는 자', '목적', '항목', '보유 기간', '근거']);
  const seller = provided.rows.find((r) => r[0].startsWith('그 공연의 판매자'));
  assert.deepEqual([seller[2], seller[3], seller[4]], ['예매자 이름·휴대폰 번호, 예매번호, 회차, 좌석, 매수', '회차가 끝난 뒤 1개월', '이용자의 동의']);
  assert.ok(provided.rows.some((r) => r[0].includes('신고기관') && r[4] === '공연법 제4조의3 제3항'));
  const [items, timing] = section('pp-8').blocks.filter((b) => b.kind === 'table');
  assert.deepEqual(timing.head, ['지점', '이전 시기', '이전 방법']);
  assert.deepEqual(timing.rows.map((r) => r[0]), items.rows.map((r) => r[0]), '지점마다 시기와 방법이 있다');
  assert.ok(!text(doc('privacy')).includes('국-10'), '직원 연락처는 이용자용 처리방침에 싣지 않는다(data-classification 국-10)');
  const rights = JSON.stringify(section('pp-4'));
  for (const phrase of ['10일 안에', '30일 안에', '이의']) assert.ok(rights.includes(phrase), phrase);
});

// 기대값의 근거: 전자상거래법 제18조 제2항·시행령 제21조의3·제25조의2, 소비자분쟁해결기준(고시 제2025-14호) 별표 2 공연업
test('LCH-185 LG-02 약관·분쟁 기준의 환급 기한·분쟁 기한·공제표가 법과 POL-032에 맞다', () => {
  for (const [slug, id] of [['terms', 'tm-5'], ['dispute', 'ds-2']]) {
    const table = doc(slug).sections.find((s) => s.id === id).blocks.find((b) => b.kind === 'table');
    assert.deepEqual(table.rows, [
      ['예매 후 24시간 안(관람일 3일 전까지)', '없음(전액 환급)'],
      ['관람일 10일 전까지', '없음(전액 환급)'],
      ['관람일 9~7일 전', '10%'],
      ['관람일 6~3일 전', '20%'],
      ['관람일 2~1일 전', '30%'],
      ['관람 당일 공연 시작 전까지', '90%'],
    ]);
  }
  const refund = JSON.stringify(doc('dispute').sections.find((s) => s.id === 'ds-4'));
  assert.ok(refund.includes('입장권은 취소하신 날부터') && refund.includes('3영업일 안') && refund.includes('연 15%'), refund);
  for (const phrase of ['아직 보내지 않은 상품은 취소하신 날부터', '회차가 취소되면 취소가 확정된 날부터']) assert.ok(refund.includes(phrase), phrase);
  assert.ok(!refund.includes('결제사 취소가 확인된 날부터'), '법이 정한 기산일보다 늦은 날을 적지 않는다');
  for (const [slug, id] of [['terms', 'tm-9'], ['dispute', 'ds-5']]) {
    const s = JSON.stringify(doc(slug).sections.find((x) => x.id === id));
    assert.ok(s.includes('3영업일 안에 진행 경과를') && s.includes('10영업일 안에'), s);
  }
});

// 기대값의 근거: 정보통신망법 제44조의2 제5항(필요한 조치의 내용·절차를 미리 약관에 밝힌다), POL-044 ⑨
// 기대값의 근거: 소비자분쟁해결기준(고시 제2025-14호) 별표 2 공연업 4)~6), POL-032, ADR-0556
test('LCH-185 LG-06 분쟁 기준에 30분 이상 지연 둘, 시간 표기 오류, 전염병의 기준과 조건이 있다', () => {
  const s = JSON.stringify(doc('dispute').sections.find((x) => x.id === 'ds-3'));
  for (const phrase of ['30분 이상 늦어졌을 때', '끝까지 보셨으면 입장료의 10%를 환급', '중단되었으면 입장료를 환급하고 10%를 더 배상', '20%를 더 배상', '실내공연', '증명할 자료', '위약금 없이 취소']) assert.ok(s.includes(phrase), phrase);
  assert.ok(JSON.stringify(doc('dispute').sections.find((x) => x.id === 'ds-5')).includes('회사는 조정 결과에 따릅니다'), '조정 수락 약속은 그대로 둔다');
});

test('LCH-185 LG-03 이용약관에 권리 침해 삭제 요청과 임시조치의 내용·절차가 있다', () => {
  const s = JSON.stringify(doc('terms').sections.find((x) => x.id === 'tm-11'));
  for (const phrase of ['삭제를 요청', '반박하는 내용', '임시조치', '30일', '글쓴이에게 바로 알리며', '이의', '/policy/community']) assert.ok(s.includes(phrase), phrase);
});

// 기대값의 근거: 전자상거래법 제21조의4·시행령 제27조의3(작성 권한, 게시기간, 등급평가 기준과 효과, 삭제 기준과 이의 절차), POL-042·POL-044
test('LCH-185 LG-04 운영정책에 후기 공개 항목 넷이 있다', () => {
  const s = JSON.stringify(doc('community').sections.find((x) => x.id === 'cp-5'));
  for (const phrase of ['결제한 계정만', '게시 기간', '1~5점', '별점이 낮다는 이유로 후기를 숨기지 않습니다', '게시물 조치 이의']) assert.ok(s.includes(phrase), phrase);
});

// 기대값의 근거: 개인정보 보호법 제37조의2 제1항·제28조의8 제2항, 작성지침(2026.4.)의 '이와 유사한 기술', data-classification 국-08 행
test('LCH-180 LG-05 처리방침은 브라우저 저장소 식별값·거부권·국-08의 나라 전부·Cloudflare의 두 역할·통계작성을 적는다', () => {
  const section = (id) => JSON.stringify(doc('privacy').sections.find((s) => s.id === id));
  const want = {
    'pp-1': ['같은 항 제4호(공정한 예매 계약의 체결·이행)'],
    'pp-2': ['연계정보를 처리한 기록은 처리한 날부터 1년', '소명·이의 내용도 분쟁 처리 기록'],
    'pp-4': ['거부·설명·재검토'],
    'pp-5': ['거부할 수 있습니다', '제37조의2 제1항 단서'],
    'pp-6': ['peaket.device', 'peaket.admissionDevice.id'],
    'pp-8': ['미국·영국·싱가포르·호주·독일·포르투갈·프랑스·일본·캐나다·네덜란드·아랍에미리트·인도·멕시코·말레이시아·스웨덴', '의심될 때만, 동의를 받은 뒤에', '동의하지 않아도 휴대폰 본인확인으로', '스스로 정한 목적'],
    'pp-9': ['통계작성', '90일'],
  };
  for (const [id, phrases] of Object.entries(want)) for (const p of phrases) assert.ok(section(id).includes(p), `${id}: ${p}`);
});

test('LCH-185 분쟁·판매 조건·게시물 운영정책의 빈 자리를 채웠다', () => {
  for (const slug of ['dispute', 'sale-terms', 'community']) {
    const d = doc(slug);
    assert.ok(d, slug);
    assert.ok(!text(d).includes('"kind":"placeholder"'), slug);
  }
  assert.ok(text(doc('dispute')).includes('3영업일'));
  assert.ok(text(doc('sale-terms')).includes('1인 1순번'));
  assert.ok(text(doc('community')).includes('권리 침해'));
});

test('LCH-180·LCH-185 필수 문서는 본문이 비어 있지 않고 주소로 찾을 수 있다', () => {
  for (const slug of ['terms', 'privacy', 'dispute', 'sale-terms', 'community', 'business']) {
    const d = getPolicyDoc(slug);
    assert.ok(d && d.sections.length > 0, slug);
    assert.ok(d.effective.length > 0, slug);
  }
  assert.equal(getPolicyDoc('nope'), undefined);
});

test('LCH-180·LCH-185 문서 절 목록이 정본 순서와 같다', () => {
  const ids = (slug) => doc(slug).sections.map((s) => s.id);
  assert.deepEqual(ids('terms'), Array.from({ length: 11 }, (_, i) => `tm-${i + 1}`));
  assert.deepEqual(ids('dispute'), Array.from({ length: 5 }, (_, i) => `ds-${i + 1}`));
  assert.deepEqual(ids('sale-terms'), Array.from({ length: 4 }, (_, i) => `st-${i + 1}`));
  assert.deepEqual(ids('community'), Array.from({ length: 5 }, (_, i) => `cp-${i + 1}`));
});

test('LCH-180·LCH-185 정책 문서 링크는 같은 출처 경로이고 정책 링크는 실제 문서를 가리킨다', () => {
  const slugs = new Set(POLICY_DOCS.map((d) => d.slug));
  for (const d of POLICY_DOCS) {
    for (const block of d.sections.flatMap((s) => s.blocks)) {
      if (block.kind !== 'link') continue;
      assert.ok(block.href.startsWith('/') && !block.href.startsWith('//'), `${d.slug}: ${block.href}`);
      const policy = block.href.match(/^\/policy\/([^/?#]+)/);
      if (policy) assert.ok(slugs.has(policy[1]), `${d.slug}: ${block.href}`);
    }
  }
});

// 기대값의 근거: docs/data.md §6(소명 본문·알림함·발송 기록·후기·신고·연계정보 처리 기록), ADR-0548 결정 1~3
test('LCH-180 LG-07 처리방침 표는 소명 3년·후기·신고 1년·알림함 1년·탈퇴 뒤 연계정보 처리 기록 1년을 적고, 하지 않는 표시·광고 보관은 적지 않는다', () => {
  const rows = doc('privacy').sections.find((x) => x.id === 'pp-1').blocks.find((b) => b.kind === 'table').rows;
  const keep = (purpose) => rows.find((r) => r[0].startsWith(purpose))?.[2] ?? '';
  assert.match(keep('본인확인'), /탈퇴해도 처리한 날부터 1년/);
  assert.match(keep('부정 예매 조사'), /소명·이의 내용은 처리가 끝난 뒤 3년/);
  assert.match(keep('예매 제한'), /3년/);
  assert.match(keep('관람 후기'), /탈퇴할 때까지.*3년/);
  assert.match(keep('후기 신고'), /처리가 끝난 뒤 1년/);
  assert.match(keep('서비스 알림'), /알림함 1년.*90일.*121일/);
  assert.doesNotMatch(text(doc('privacy')), /표시·광고 기록/);
});

test('LCH-185 LG-08 후기 기준은 통보 때 같은 글쓴이의 다른 후기도 자동으로 가리는 것과 되돌리는 길을 적는다', () => {
  const s = JSON.stringify(doc('community').sections.find((x) => x.id === 'cp-5'));
  for (const phrase of ['같은 글쓴이의 후기', '자동으로 함께 가립니다', '다시 보이게', '통보가 철회되면', '게시물 조치 이의']) assert.ok(s.includes(phrase), phrase);
  assert.ok(!s.includes('때에만'));
});

// 처리방침의 쿠키 보관 기간이 쿠키를 주는 코드와 어긋나면 실패한다. 새 팬 쿠키를 더하면 이 표와 처리방침에 함께 더한다
test('LCH-180 LG-09 쿠키 표의 이름과 보관 기간은 쿠키를 주는 코드의 값과 같다', () => {
  const src = (path) => readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');
  const cookies = src('apps/web/src/features/social-login/server/cookies.ts');
  const locale = src('apps/web/src/shared/i18n/locale-cookie.ts');
  const session = src('services/identity-svc/src/modules/session/domain/session.ts');
  const entry = src('services/queue-svc/edge/entry-viewer-request.js');
  const visit = src('services/queue-svc/edge/preverify-viewer-response.js');
  /** 코드의 곱셈식(10 * 60_000)이나 수를 초로 읽는다 */
  const seconds = (text, re, unit) => {
    const found = re.exec(text)?.[1];
    assert.ok(found, String(re));
    return found.split('*').reduce((n, x) => n * Number(x.trim().replaceAll('_', '')), 1) / unit;
  };
  const ms = (name) => seconds(cookies, new RegExp(`${name} = ([\\d_ *]+);`), 1000);
  const DAY = 86_400;
  const sessionText = (idle, max) => `마지막 이용 뒤 ${idle / DAY}일, 로그인 뒤 길어도 ${max / DAY}일`;
  const login = sessionText(seconds(session, /SESSION_IDLE_MS = ([\d_ *]+);/, 1000), seconds(session, /SESSION_ABSOLUTE_MS = ([\d_ *]+);/, 1000));
  const minutes = (s) => `${s / 60}분`;
  const expected = {
    '__Host-peaket_fv': `${seconds(visit, /Max-Age=(\d+)/, 1) / DAY / 365}년`,
    '__Host-peaket_oidc': minutes(ms('PROGRESS_TTL_MS')),
    '__Secure-peaket_at': `${login}(담긴 토큰은 ${minutes(seconds(session, /ACCESS_TOKEN_TTL_MS = ([\d_ *]+);/, 1000))})`,
    '__Secure-peaket_rt': login,
    '__Host-peaket_arr': minutes(seconds(entry, /Max-Age=(\d+)/, 1)),
    '__Host-peaket_link': minutes(ms('LINK_TTL_MS')),
    '__Host-peaket_locale': `${seconds(locale, /LOCALE_COOKIE_MAX_AGE = ([\d_ *]+);/, 1) / DAY}일`,
    '__Host-peaket_reauth': minutes(ms('REAUTH_RESULT_TTL_MS')),
  };
  const table = doc('privacy').sections.find((x) => x.id === 'pp-6').blocks.find((b) => b.kind === 'table');
  assert.deepEqual(Object.fromEntries(table.rows.map((r) => [r[0], r[2]])), expected);
  // 코드가 주는 팬 쿠키가 표에 모두 있다(현장 스태프 쿠키는 팬 처리방침의 대상이 아니다)
  const names = [cookies, locale, entry, visit].flatMap((x) => [...x.matchAll(/'(__(?:Host|Secure)-peaket_[a-z_]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(names)].filter((n) => !n.includes('_staff_')).sort(), Object.keys(expected).sort());
});
