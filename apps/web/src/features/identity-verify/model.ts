// SCR-006 본인확인 흐름의 문구와 결과 종류(d5 §5.6 상태 표, 캔버스 보드 SCR-006-m·t·d). 문구는 d5 표가 정본이다(docs/planning/04 SCR-006).
// 별도 화면이 없다: 부르는 화면의 [휴대폰 본인확인]이 기관 창을 바로 열고, 결과는 부르는 화면 위 대화상자로 보인다(ADR-0063).

/** 부르는 목적: 가입·유효기간 지남·번호 바꾸기·주문 연락처 등록(contact, ADR-0631) · 재확인(SCR-009) · 부스 대조(SCR-013 ⑩) */
export type VerifyPurpose = 'contact' | 'reverify' | 'booth';

/** 기관 창의 결과. success는 토스트만, 나머지는 결과 대화상자 */
export type VerifyOutcome = 'success' | 'closed' | 'down' | 'other' | 'under14' | 'mismatch' | 'popup';

/** 버튼 위 목적 문구 한 줄(①) */
export const VERIFY_PURPOSE_TEXT: Record<VerifyPurpose, string> = {
  contact: '한 사람이 한 계정으로 예매하도록 1년에 한 번 확인합니다. 인증한 번호는 주문 연락처로 씁니다',
  reverify: '같은 분인지 다시 확인합니다',
  booth: '이 티켓을 가진 분과 같은 분인지 대조합니다. 대조 결과만 남기고 연계정보는 버립니다',
};

/** 기관 창이 열린 동안 부르는 화면의 진행 글(②) */
export const VERIFY_WAITING_TEXT = '본인확인 창에서 진행해 주세요';
/** 완료 토스트 */
export const VERIFY_DONE_TOAST = '본인확인을 마쳤습니다';

export interface VerifyResultCopy {
  title: string;
  body: string;
  /** 키트 아이콘 이름(ic-…) */
  icon: string;
  tone: 'danger' | 'warning';
  /** login: [로그인][닫기] · home: [홈으로]만 · close: [확인]만 */
  action: 'login' | 'home' | 'close';
  /** 본문이 길어 작은 글씨(t-sm)로 쓴다 */
  small?: boolean;
  /** 대화상자 최대 폭(px) */
  maxWidth?: number;
}

/** 결과 대화상자 문구(d5 §5.6 표 · 보드 dlg*) */
export const VERIFY_RESULT_COPY: Record<Exclude<VerifyOutcome, 'success'>, VerifyResultCopy> = {
  closed: { title: '본인확인을 마치지 못했습니다', body: '다시 시도해 주세요', icon: 'alert-circle', tone: 'danger', action: 'close' },
  down: { title: '지금은 본인확인을 할 수 없습니다', body: '잠시 후 다시 시도해 주세요', icon: 'alert', tone: 'warning', action: 'close' },
  other: { title: '이미 다른 계정에서 본인확인한 분입니다', body: '그 계정으로 로그인해 주세요', icon: 'user', tone: 'danger', action: 'login' },
  under14: {
    title: '만 14세 미만은 피켓을 이용할 수 없습니다',
    body: '휴대폰 본인확인 결과 만 14세 미만으로 확인되어 이 계정을 삭제합니다. 본인확인 결과는 저장하지 않았습니다. 주문·결제 기록은 법에 따라 5년간 분리 보관 후 파기됩니다.',
    icon: 'ban',
    tone: 'danger',
    action: 'home',
    small: true,
    maxWidth: 480,
  },
  mismatch: { title: '티켓을 가진 분과 다른 분으로 확인되었습니다', body: '부스 직원에게 문의해 주세요', icon: 'x-circle', tone: 'danger', action: 'close' },
  popup: { title: '팝업이 차단되었습니다', body: '브라우저에서 팝업을 허용한 뒤 다시 눌러 주세요', icon: 'ban', tone: 'warning', action: 'close' },
};

/** 부스 재발급 1/3단계 대조 동의(보드 dlgConsent, SCR-013 ⑩ 동의 시트) */
/** 동의 시트의 문구(부스 대조, 연계정보 별도 동의) */
export interface ConsentSheetCopy {
  readonly eyebrow: string;
  readonly title: string;
  readonly items: readonly { readonly term: string; readonly desc: string }[];
  readonly checkbox: string;
  readonly error: string;
  readonly confirm: string;
}

/**
 * 공연법 적용 대상이 아닌 입장권(일반 팬미팅) 때문에 처음 본인확인할 때 받는 연계정보 별도 동의(정보통신망법 §23의5④ 단서, ADR-0550).
 * 공연법 대상 입장권에는 법정 의무(공연법 §4의2②)가 근거라 묻지 않는다
 */
export const CI_CONSENT: ConsentSheetCopy = {
  eyebrow: '이 공연에만 필요한 동의',
  title: '연계정보 이용 동의',
  items: [
    { term: '목적', desc: '한 사람이 한 계정으로 예매하는지 확인합니다' },
    { term: '항목', desc: '본인확인기관이 주는 연계정보. 되돌릴 수 없는 값으로 바꾸어 저장합니다' },
    { term: '보유 기간', desc: '회원 탈퇴 때까지. 동의는 계정 설정에서 철회할 수 있습니다. 부정 예매로 이용 제한을 받는 중에 탈퇴하면 그 제한이 끝날 때까지' },
    { term: '거부권과 불이익', desc: '동의를 거부할 수 있습니다. 거부하면 이 공연은 온라인으로 예매할 수 없습니다. 다른 방법이 필요하면 고객 문의로 알려 주세요' },
  ],
  checkbox: '연계정보 이용에 동의합니다',
  error: '동의를 확인해 주세요',
  confirm: '동의하고 본인확인',
};

/** 가입할 때 본인확인 앞에 받는 연계정보 이용 동의(ADR-0631 결정 7) */
export const SIGNUP_CI_CONSENT: ConsentSheetCopy = {
  ...CI_CONSENT,
  eyebrow: '가입에 필요한 동의',
  items: CI_CONSENT.items.map((item) =>
    item.term === '거부권과 불이익'
      ? { ...item, desc: '동의를 거부할 수 있습니다. 거부하면 가입할 수 없지만 공연은 로그인 없이 둘러볼 수 있습니다. 다른 방법이 필요하면 고객 문의로 알려 주세요' }
      : item,
  ),
};

export const BOOTH_CONSENT = {
  eyebrow: '부스 재발급 1/3단계',
  title: '본인확인 결과 대조 동의',
  items: [
    { term: '목적', desc: '입장이 시작된 뒤 이 티켓을 다시 받으려는 분이 티켓을 가진 계정의 본인인지 대조합니다' },
    {
      term: '항목',
      desc: '휴대폰 본인확인 결과의 연계정보(대조한 뒤 바로 버립니다), 대조 결과(일치 여부)와 요청 일시. 이름·생년월일 등 다른 본인확인 결과는 받는 즉시 버립니다',
    },
    { term: '보유 기간', desc: '연계정보는 저장하지 않습니다. 대조 결과는 공연(회차)이 끝나고 1년까지' },
    {
      term: '거부권과 불이익',
      desc: '동의를 거부할 수 있습니다. 동의하지 않으면 부스에서 티켓을 다시 받을 수 없습니다. 입장 방법은 현장 직원에게 문의해 주세요',
    },
  ],
  checkbox: '대조 목적에 동의합니다 (필수)',
  error: '동의해야 휴대폰 본인확인을 시작할 수 있습니다',
  confirm: '동의하고 휴대폰 본인확인',
} as const;

/** 시험용 기관 화면에서 고르는 결과(d5 §5.6 '시연 흉내 방법': 여섯 결과와 팝업이 막힌 경우). 부스 대조는 만 나이를 계산하지 않고 불일치가 있다 */
export function demoOutcomes(purpose: VerifyPurpose): { value: VerifyOutcome; label: string }[] {
  const base: { value: VerifyOutcome; label: string }[] = [
    { value: 'success', label: '성공' },
    { value: 'closed', label: '실패·창 닫기' },
    { value: 'down', label: '기관 장애' },
  ];
  if (purpose === 'booth') return [...base, { value: 'mismatch', label: '다른 분' }, { value: 'popup', label: '팝업이 막힌 경우' }];
  return [...base, { value: 'other', label: '다른 계정의 본인' }, { value: 'under14', label: '만 14세 미만' }, { value: 'popup', label: '팝업이 막힌 경우' }];
}
