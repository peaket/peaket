// SCR-048 판매 정책 규칙을 읽는 글로 바꾼다(d5 §7.9). 문장은 파트너 콘솔·서버와 같은 규칙 문법 꾸러미가 만든다.
import '@peaket/validation/zod-browser';
import { describeSalePolicyRule, readSalePolicyRule, type SalePolicyNaming, type SalePolicyRuleText } from '@peaket/validation/sale-policy';
import { kstDateTime } from '@/shared/lib/kst';
import { startsAtOf, type SaleReviewDetail } from './sale-review';

type PolicySource = Pick<SaleReviewDetail, 'salePolicy' | 'salePolicyNames' | 'events'>;

function namingOf({ salePolicyNames: { grades, lists }, events }: PolicySource): SalePolicyNaming {
  const rounds = new Map(events.map((e) => [e.eventId.toLowerCase(), kstDateTime(startsAtOf(e))]));
  return {
    round: (eventId) => rounds.get(eventId) ?? "'이 공연에 없음'",
    grade: (tierId) => grades.get(tierId) ?? "'좌석맵에 없음'",
    list: (key) => (lists.has(key) ? `'${lists.get(key)}' 명단` : '아직 올리지 않은 명단'),
    time: kstDateTime,
  };
}

/** 규칙마다의 글. 읽지 못하는 규칙은 null이다 */
export function salePolicyTexts(detail: PolicySource): (SalePolicyRuleText | null)[] {
  const naming = namingOf(detail);
  return detail.salePolicy.map((raw) => {
    const rule = readSalePolicyRule(raw);
    return rule && describeSalePolicyRule(rule, naming);
  });
}
