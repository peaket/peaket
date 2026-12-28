// SCR-047 팬 통지 문안 미리보기(d5 §9.3 ①~④). 판정자가 적는 사유가 팬에게 어떻게 읽히는지 보인다.
// 장소·매수·금액·계좌 안내처럼 받는 사람마다 다른 문단은 시스템이 채우므로 여기서는 모두에게 가는 문단만 그린다.
import { kstDateTime } from '@/shared/lib/kst';
import type { DetailView } from './live';

export type FanAudience = 'PAYER' | 'HOLDER';

export interface FanNotice {
  subject: string;
  paragraphs: string[];
}

export interface FanNoticeInput {
  kind: DetailView['kind'];
  title: string | null;
  startsAt: string | null;
  newStartsAt: string | null;
  fault: DetailView['fault'];
  reason: string;
}

const MISSING_REASON = '(팬 통지 사유를 적으면 여기에 들어갑니다)';
/** 배상 대상인 귀책(소비자분쟁해결기준) */
const isCompensated = (fault: DetailView['fault']) => fault === 'ORGANIZER' || fault === 'CONTENT_CHANGE';

function cancelNotice(i: FanNoticeInput, audience: FanAudience, title: string, reason: string): FanNotice {
  const at = i.startsAt ? ` ${kstDateTime(i.startsAt)}` : '';
  const head = [`${title}${at} 공연이 취소되었습니다.`, `취소 사유: ${reason}`];
  const subject = `[피켓] ${title}${at} 공연이 취소되었습니다`;
  if (audience === 'HOLDER') {
    return { subject, paragraphs: [...head, '가지고 계신 티켓은 양도받은 티켓이라 환급은 결제하신 분께 갑니다. 티켓값을 주고받으셨다면 결제하신 분과 직접 정산해 주세요. 이 공연의 티켓은 더 이상 입장에 쓸 수 없습니다.'] };
  }
  return {
    subject,
    paragraphs: [
      ...head,
      '결제하신 금액은 공제 없이 전액 환급합니다. 결제하신 수단으로 3영업일 안에 결제 취소를 마치며, 카드사나 은행에 따라 실제로 돌려받는 날은 이보다 늦을 수 있습니다.',
      ...(isCompensated(i.fault) ? ['이번 취소는 소비자분쟁해결기준의 배상 대상으로 판정되어, 배상금(실제 결제 금액의 10%)을 판매자를 대신해 피켓이 먼저 지급합니다.'] : []),
      '이 공연의 티켓은 더 이상 입장에 쓸 수 없습니다. 환급 진행 상황은 마이 티켓의 예매 내역에서 볼 수 있습니다.',
    ],
  };
}

function postponeNotice(i: FanNoticeInput, audience: FanAudience, title: string, reason: string): FanNotice {
  const to = kstDateTime(i.newStartsAt);
  const dates = i.startsAt ? [`원래 일정: ${kstDateTime(i.startsAt)}`] : [];
  const head = [`${title} 공연 일정이 바뀌었습니다.`, ...dates, `바뀐 일정: ${to}`, `바뀐 사유: ${reason}`, '가지고 계신 티켓은 바뀐 일정에 그대로 쓸 수 있습니다.'];
  const subject = `[피켓] ${title} 공연 일정이 ${to}로 바뀌었습니다`;
  if (audience === 'HOLDER') {
    return { subject, paragraphs: [...head, '환급은 결제하신 분만 신청할 수 있어, 원하시면 입장 시작 전까지 마이 티켓에서 [결제자에게 돌려주기]로 티켓을 돌려준 뒤 결제하신 분이 신청합니다.'] };
  }
  return {
    subject,
    paragraphs: [
      ...head,
      '바뀐 일정에 관람하기 어려우시면 바뀐 공연 시작 전까지 공제 없이 전액 환급을 신청할 수 있습니다. 마이 티켓에서 티켓을 열고 [환급 신청]을 누르세요.',
      ...(isCompensated(i.fault) ? ['이번 일정 변경은 소비자분쟁해결기준의 배상 대상으로 판정되어, 환급 신청과 관계없이 배상금(실제 결제 금액의 10%)을 판매자를 대신해 피켓이 먼저 지급합니다.'] : []),
    ],
  };
}

export function fanNoticeOf(i: FanNoticeInput, audience: FanAudience): FanNotice {
  const title = i.title ?? '(공연 이름)';
  const reason = i.reason.trim() || MISSING_REASON;
  return i.kind === 'POSTPONE' ? postponeNotice(i, audience, title, reason) : cancelNotice(i, audience, title, reason);
}
