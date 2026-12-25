// 소명 화면과 동의 화면이 실제로 그리는 글이 세 언어로 모두 옮겨지는지 본다(NFR-024, SCR-042, SCR-005, SCR-006).
// scripts/l10n-phrases.test.mjs는 열쇠가 있는지만 본다. 여기서는 모델이 만든 글(날짜, 이름표, 상태)을 넣어 한국어가 남지 않는지 본다.
// 실행(apps/web): node --test src/_pages/appeal/ui/l10n.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createTranslator } from '../../../shared/i18n/phrase.ts';
import { BOOTH_CONSENT, CI_CONSENT } from '../../../features/identity-verify/model.ts';
import { MARKETING_NOTICE, MARKETING_USE_NOTICE, PHONE_NOTICE } from '../../../entities/consent-notice/model.ts';
import * as m from '../model/fraud-live.ts';

const NOW = Date.parse('2027-01-05T03:00:00Z');
const RAW = {
  caseId: 'c',
  eventId: 'e',
  party: 'PAYER',
  dueAt: '2027-01-06T03:00:00Z',
  status: 'OPEN',
  lockActive: true,
  reasonCategories: ['MACRO_BOT', 'QUEUE_BYPASS', 'CAPTCHA_BYPASS', 'ACCOUNT_LENDING', 'LIMIT_EVASION', '모르는 값'],
  objectionDueAt: '2027-01-08T03:00:00Z',
  priorityPurchases: [{ grantId: 'g', seatLabel: 'A구역 3열 12번', price: 99_000, expiresAt: '2027-01-07T03:00:00Z', status: 'OFFERED' }],
};
const view = (o = {}) => m.mapFraudLive({ ...RAW, ...o }, NOW);

/** 소명 화면(FraudAppealLive)의 글. 값이 든 줄은 화면과 같은 꼴로 잇는다 */
function appealTexts() {
  const date = m.fraudDateText(NOW);
  return [
    ...['OPEN', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'EXPIRED'].map((status) => `${m.fraudDeadlineText(view())} · 상태 ${m.fraudStatusText(view({ status }))}`),
    '확인하려는 내용',
    ...m.reasonLabels(view()),
    ...['NONE', 'SUBMITTED', 'ACCEPTED', 'REJECTED'].map((objectionStatus) => m.objectionText(view({ objectionStatus }), NOW)),
    m.objectionText(view({ objectionDueAt: '2027-01-01T00:00:00Z' }), NOW),
    ...['submitted', 'decided', 'expired', 'not-open'].map(m.submissionClosedText),
    ...[401, 409, 422, 503, 500].map((status) => m.fraudAppealProblem({ status }).message),
    m.holderTicketText(view({ party: 'HOLDER', heldTicketIds: ['a', 'b'] })),
    '취소하지 않는 표 2매. 그대로 입장할 수 있습니다',
    `잠긴 표 1매 · 양도 잠금(늦어도 ${date}까지)`,
    '잠긴 표 0매 · 잠금 풀림',
    '취소된 표 2매',
    `이용 제한 ${date}까지`,
    ...m.priorityPurchaseRows(view(), NOW).map((p) => `${p.seatLabel} · ${p.priceText} · ${p.deadlineText}`),
    m.appealContentError(''),
    m.appealContentError('가'.repeat(2_001)),
  ];
}
const sheetTexts = (c) => [c.eyebrow, c.title, c.checkbox, c.error, c.confirm, ...c.items.flatMap((i) => [i.term, i.desc])];
const consentTexts = () => [...[MARKETING_NOTICE, MARKETING_USE_NOTICE, PHONE_NOTICE].flatMap((n) => n.flatMap((i) => [i.term, i.desc])), ...sheetTexts(CI_CONSENT), ...sheetTexts(BOOTH_CONSENT)];

for (const [name, texts] of [['소명 화면', appealTexts], ['동의 화면', consentTexts]]) {
  test(`NFR-024 L10N-APPEAL ${name}이 그리는 글에 세 언어 모두 한국어가 남지 않는다`, () => {
    const all = texts();
    assert.ok(all.length >= 20 && all.every((t) => typeof t === 'string' && t !== ''), `글 ${all.length}개`);
    for (const lang of ['en', 'ja', 'zh']) {
      const t = createTranslator(lang, JSON.parse(readFileSync(new URL(`../../../shared/i18n/phrases/${lang}.json`, import.meta.url), 'utf8')));
      assert.deepEqual(all.map((s) => [s, t.text(s)]).filter(([, out]) => /[가-힣]/.test(out)), [], lang);
    }
  });
}
