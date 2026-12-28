// 보안 사고 이용자 통지의 문안 틀(control-tower §9.1 문안 A·A2·A3·B). [ ]는 담당자가 채울 자리다.
// 콘솔에는 보내는 기능이 없다. 문안을 채워 복사하고, 보낸 뒤 신고·통지 기록에 적는다.
import { kstDateTime } from '@/shared/lib/kst';

export type UserNoticeKind = 'A' | 'A2' | 'A3' | 'B';

export const USER_NOTICE_LABELS: Readonly<Record<UserNoticeKind, string>> = {
  A: '개인정보 유출 통지',
  A2: '개인정보 유출 가능성 통지',
  A3: '유출되지 않음 확인',
  B: '침해사고 이용자 통지',
};
const TITLES: Readonly<Record<UserNoticeKind, string>> = {
  A: '[피켓] 개인정보 유출 사실을 알려 드립니다',
  A2: '[피켓] 개인정보 유출 가능성을 알려 드립니다',
  A3: '[피켓] 개인정보가 유출되지 않은 것으로 확인되었습니다',
  B: '[피켓] 침해사고 발생과 대응 내용을 알려 드립니다',
};
/** 법이 정한 항목. '확인 중'으로 먼저 보낼 수 있는 것과 없는 것은 §9.1 '필수 항목 대조'에 있다 */
const REQUIRED: Readonly<Record<UserNoticeKind, readonly string[]>> = {
  A: ['유출된 개인정보 항목', '유출 시점과 경위', '회원님이 하실 수 있는 일', '대응 조치와 피해 구제 절차', '피해 신고·문의', '법적 권리와 행사 방법'],
  A2: ['유출 가능성이 있는 항목', '의심 시점과 경위', '회원님이 하실 수 있는 일', '대응 조치와 피해 구제 절차', '피해 신고·문의'],
  A3: ['확인 일시', '조사 결과 요약', '문의처'],
  B: ['발생 일시·원인·피해 내용', '대응 현황', '회원님이 하실 수 있는 일', '피해 구제 조치', '피해 구제 문의'],
};

export const userNoticeTitle = (kind: UserNoticeKind): string => TITLES[kind];
export const userNoticeRequired = (kind: UserNoticeKind): readonly string[] => REQUIRED[kind];

/** 사고 종류에 맞는 첫 문안 */
export function userNoticeKindOf(incidentKind: string): UserNoticeKind {
  if (incidentKind === 'INTRUSION') return 'B';
  return incidentKind === 'PERSONAL_DATA_POSSIBLE' ? 'A2' : 'A';
}

const HELLO = '안녕하세요, PEAKET(피켓)입니다.';
const CONTACT = '[담당 부서] · 전화 [번호]([운영 시간]) · 이메일 [주소] · PEAKET 고객센터 문의';
const LEAK_ADVICE = `   - PEAKET은 이메일·문자·전화로 결제 정보, 인증번호, 로그인 정보를 묻지 않습니다. PEAKET을 사칭한 연락에는 답하지 말고 아래 연락처로 알려 주세요.
   - [사고별 대처 방법]`;
const LEAK_ACTIONS = `   - 대응 조치: [접근 경로 차단·취약점 보완·회수 요청·관계 기관 신고와 일시]
   - 피해 구제 절차: [피해를 알리면 언제까지 어떻게 구제하는지]`;
const UNCONFIRMED = '아직 확인 중인 내용: [확인 중인 것. 없으면 이 문단을 지웁니다]. 확인되는 대로 바로 다시 알려 드리겠습니다.';

/** 문안 본문. 인지 시각만 사고 기록에서 채우고, 나머지는 빈칸으로 둔다 */
export function userNoticeBody(kind: UserNoticeKind, incident: { awareAt: string }): string {
  const aware = Number.isFinite(Date.parse(incident.awareAt)) ? kstDateTime(incident.awareAt) : '[인지 일시]';
  if (kind === 'A3') {
    return `${HELLO}
[유출 가능성 통지를 보낸 날짜]에 알려 드린 개인정보 유출 가능성을 조사한 결과, 회원님의 개인정보는 유출되지 않은 것으로 [확인 일시]에 확인했습니다. [조사 결과 요약]. 문의: [담당 부서] · [연락처]`;
  }
  if (kind === 'A2') {
    return `${HELLO}
[불법 접근 시점] 무렵 PEAKET [시스템]에 외부의 불법적인 접근이 있었던 사실을 ${aware}에 확인했습니다. 회원님의 개인정보가 실제로 유출되었는지는 아직 확인 중이며, 유출되었을 가능성이 있어 개인정보 보호법 제34조제2항에 따라 미리 알려 드립니다.

1. 유출 가능성이 있는 개인정보 항목: [항목 이름]
2. 유출이 있었을 것으로 의심되는 시점과 경위: [시점] · [경위]
3. 피해를 줄이기 위해 회원님이 하실 수 있는 일:
${LEAK_ADVICE}
4. PEAKET의 대응 조치와 피해 구제 절차:
${LEAK_ACTIONS}
5. 피해 신고·문의: ${CONTACT}
6. 유출 여부가 확정되면 다시 알려 드리겠습니다. 유출이 확인되면 유출 사실을, 유출되지 않은 것으로 확인되면 그 사실을 바로 알려 드립니다.`;
  }
  if (kind === 'B') {
    return `${HELLO}
[발생 일시]에 PEAKET [서비스]를 겨냥한 [공격 유형]으로 [피해 요약] 침해사고가 발생했습니다. 불편을 드려 죄송합니다. 정보통신망 이용촉진 및 정보보호 등에 관한 법률 제48조의3에 따라 아래 내용을 알려 드립니다.

1. 발생 일시, 원인, 피해 내용:
   - 발생 일시: [시작~끝, 이어지는 중이면 '이어지는 중']
   - 원인: [원인]
   - 피해 내용: [피해 내용] · 회원 정보 유출: [유출되지 않은 것으로 확인 / 확인 중 / 유출됨(따로 알려 드림)]
2. PEAKET의 대응 현황: [공격 차단·서비스 복구·추가 보호 조치·관계 기관 신고와 일시]
3. 피해를 줄이기 위해 회원님이 하실 수 있는 일:
   - PEAKET은 이메일·문자·전화로 결제 정보, 인증번호, 로그인 정보를 묻지 않습니다. '예매 재개'나 '보상'을 내세운 링크는 누르지 말고 PEAKET 주소를 직접 입력해 접속해 주세요.
   - [사고별 대처 방법]
4. 피해 구제 조치: [결제가 끝나지 않은 주문의 처리, 취소 수수료 면제 범위, 보상 기준과 신청 방법]
5. 피해 구제 문의: ${CONTACT}

${UNCONFIRMED}

PEAKET(피켓) · [정보보호 담당 부서]`;
  }
  return `${HELLO}
회원님의 개인정보가 유출된 사실을 ${aware}에 확인했습니다. 걱정을 끼쳐 드려 죄송합니다. 개인정보 보호법 제34조에 따라 아래 내용을 알려 드립니다.

1. 유출된 개인정보 항목: [항목 이름] [관계없는 항목]
2. 유출된 시점과 경위: [유출 시점] · [경위]
3. 피해를 줄이기 위해 회원님이 하실 수 있는 일:
${LEAK_ADVICE}
4. PEAKET의 대응 조치와 피해 구제 절차:
${LEAK_ACTIONS}
5. 피해 신고·문의: ${CONTACT}
6. 회원님의 법적 권리와 행사 방법:
   - PEAKET이 개인정보 보호법을 위반해 손해를 입으셨다면 손해배상을 청구하실 수 있습니다(개인정보 보호법 제39조).
   - PEAKET의 고의 또는 과실로 유출된 경우 300만원 이하의 범위에서 상당한 금액을 손해액으로 하여 배상을 청구하실 수 있습니다(같은 법 제39조의2).
   - 개인정보 분쟁조정위원회에 분쟁조정을 신청하실 수 있습니다(같은 법 제43조). [신청 방법·연락처, 보낼 때 다시 확인]

${UNCONFIRMED}

PEAKET(피켓) · 개인정보 보호책임자 [이름·직책] · [연락처]`;
}

/** 아직 채우지 않은 자리의 수 */
export const blankCount = (body: string): number => body.match(/\[[^\[\]]+\]/g)?.length ?? 0;
