// LCH-180·LCH-185 약관·처리방침 본문 검사(docs/security/data-classification.md, POL-027, POL-046).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POLICY_DOCS, getPolicyDoc } from './model.ts';

const doc = (slug) => POLICY_DOCS.find((d) => d.slug === slug);
const text = (d) => JSON.stringify(d);

test('LCH-180 처리방침은 목적·파기·위탁·권리·자동화 결정·쿠키·책임자·국외 이전·가명정보·부정 예매 조사를 담는다', () => {
  const p = doc('privacy');
  assert.ok(p);
  assert.deepEqual(p.sections.map((s) => s.id), ['pp-1', 'pp-2', 'pp-3', 'pp-4', 'pp-5', 'pp-6', 'pp-7', 'pp-8', 'pp-9', 'pp-10']);
  for (const phrase of ['처리 목적', '파기', '위탁', '정보주체의 권리', '자동화된 결정', '쿠키', '개인정보 보호책임자', '국외 이전', '가명정보', '부정 예매 조사']) {
    assert.ok(text(p).includes(phrase), phrase);
  }
  assert.ok(text(p).includes('__Host-peaket_fv'));
  assert.ok(text(p).includes('일본(도쿄)'));
  assert.ok(text(p).includes('전액 환급') === false, '처리방침에는 약관 환급 문구를 넣지 않는다');
});

// 기대값의 근거: ADR-0472 결정 3, docs/security/data-classification.md '국외 이전 목록' 국-07 행
test('LCH-180 국-07 ① 처리방침 국외 이전 표의 오류 도구 줄은 이전 항목·미국(아이오와)·Sentry 운영사·목적·30일 보관을 적는다', () => {
  const tables = doc('privacy').sections.flatMap((s) => s.blocks).filter((b) => b.kind === 'table');
  const found = tables.flatMap((t) => t.rows.filter((r) => r[0] === '국-07').map((r) => ({ head: t.head, row: r })));
  assert.equal(found.length, 1, '국-07 줄은 처리방침에 하나다');
  const [{ head, row }] = found;
  assert.deepEqual(head, ['지점', '이전 항목', '나라(리전)', '받는 자', '목적', '보유 기간']);
  assert.deepEqual(row, [
    '국-07',
    '오류 종류·스택 트레이스·화면 경로·브라우저/OS 판·릴리스·가명 accountRef·browserTraceId',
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
  assert.deepEqual(ids('terms'), Array.from({ length: 10 }, (_, i) => `tm-${i + 1}`));
  assert.deepEqual(ids('dispute'), Array.from({ length: 5 }, (_, i) => `ds-${i + 1}`));
  assert.deepEqual(ids('sale-terms'), Array.from({ length: 4 }, (_, i) => `st-${i + 1}`));
  assert.deepEqual(ids('community'), Array.from({ length: 4 }, (_, i) => `cp-${i + 1}`));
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
