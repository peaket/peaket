// 선택 동의마다 보이는 법정 고지 넷(개인정보 보호법 §15②, ADR-0550). 가입 화면(SCR-005)과 계정 설정(SCR-017)이 함께 쓴다.
// 값은 처리방침 pp-1과 docs/planning/03 §1.2에서 왔다. 바꾸면 identity-svc의 고지 문안 판(domain/signup.ts CONSENT_NOTICE_VERSIONS)도 올린다.
export type ConsentNotice = readonly { readonly term: '목적' | '항목' | '보유 기간' | '거부할 권리'; readonly desc: string }[];

const UNTIL = '동의를 철회하거나 탈퇴할 때까지';

export const MARKETING_NOTICE: ConsentNotice = [
  { term: '목적', desc: '피켓이 이메일과 웹 푸시로 보내는 공연·상품 소식(광고)' },
  { term: '항목', desc: '수신 동의 여부와 동의한 일시, 받는 방법' },
  { term: '보유 기간', desc: UNTIL },
  { term: '거부할 권리', desc: '동의하지 않아도 가입과 예매에 불이익이 없습니다. 광고만 받지 않습니다' },
];
export const MARKETING_USE_NOTICE: ConsentNotice = [
  { term: '목적', desc: '공연·상품 소식을 보내는 데 내 개인정보를 이용' },
  { term: '항목', desc: '계정 이메일, 웹 푸시 구독 주소' },
  { term: '보유 기간', desc: UNTIL },
  { term: '거부할 권리', desc: '동의하지 않아도 가입과 예매에 불이익이 없습니다. 이 동의와 광고성 정보 수신 동의가 모두 있을 때만 광고를 보냅니다' },
];
export const PHONE_NOTICE: ConsentNotice = [
  { term: '목적', desc: '양도받는 분 찾기, 공연 당일 문자 알림' },
  { term: '항목', desc: '휴대폰 번호' },
  { term: '보유 기간', desc: UNTIL },
  { term: '거부할 권리', desc: '동의하지 않아도 가입할 수 있습니다. 번호로 양도받기와 공연 당일 문자 알림은 쓸 수 없습니다' },
];
