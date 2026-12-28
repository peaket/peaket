// 실행 전 모의(dry-run) 기록의 이름·까닭·식을 사람이 읽는 글로 바꾼다. 기록에는 서버의 칸 이름(currentTarget, input-unavailable:…)이 그대로 들어 있다.
// 이름을 모르는 칸은 값을 버리지 않고 '이름을 모르는 값'으로 보인다.
const VALUE_LABELS: Record<string, string> = {
  currentTarget: '지금 목표',
  targetNew: '새 목표',
  slotsUsed: '예매 단계 인원',
  soonAdmitted: '곧 입장할 인원',
  inFlight: '들어오는 중인 인원',
  admitRatio: '입장 비율',
  avgDwellSeconds: '평균 머무는 시간(초)',
  servingRateCap: '순번 부르기 상한(초당)',
  servingRate: '순번 부르기 속도(초당)',
  vacancy: '처음 채울 빈자리',
  fillSeconds: '빈자리를 채우는 시간(초)',
  steadyAdmissionRate: '안정된 뒤 입장 속도(초당)',
  reachSeconds: '새 목표에 닿는 시간(초)',
  direction: '목표가 오르는지 내리는지',
  paymentSessions: '진행 중 결제',
  purchaseSessions: '예매 단계 인원',
  holdsPerSecond5m: '최근 5분 새 좌석 선점(초당)',
  paymentAcceptsPerSecond5m: '최근 5분 결제 접수(초당)',
  waiting: '대기 인원',
  requests5m: '최근 5분 요청 수',
  entryAttempts5m: '최근 5분 진입 시도',
  pgTps: '결제사 승인 상한(초당)',
  currentPgTps: '지금 결제사의 승인 상한(초당)',
  newPgTps: '새 결제사의 승인 상한(초당)',
  paymentRatio: '결제 비율',
  safetyFactor: '안전 계수',
  admissionTargetCapNow: '지금 동시 입장 상한',
  admissionTargetCapNew: '바뀐 뒤 동시 입장 상한',
  admissionTargetMax: '동시 입장 절대 상한',
  admissionTargetMin: '동시 입장 절대 하한',
};

/** 'admissionTargetCapNew:<회차 ID>' → '바뀐 뒤 동시 입장 상한(회차 …1a2b3c4d)' */
export function valueLabel(key: string): string {
  const [name = '', eventId] = key.split(':');
  const label = VALUE_LABELS[name] ?? '이름을 모르는 값';
  return eventId ? `${label}(회차 …${eventId.slice(-8)})` : label;
}

/** 식의 칸 이름만 바꾸고 나머지 글자는 그대로 둔다 */
export const formulaText = (formula: string): string =>
  formula.replace(/[A-Za-z][A-Za-z0-9]*/g, (name) => VALUE_LABELS[name] ?? ({ min: '더 작은 값', ln: '자연로그' } as Record<string, string>)[name] ?? name);

const SOURCE_LABELS: Record<string, string> = {
  'admission-ctrl': '입장 제어',
  'queue-svc': '대기열',
  'queue-redis': '대기열',
  'purchase-svc': '좌석·주문',
  'purchase-db': '주문 기록',
  'payment-svc': '결제',
};
export const sourceText = (source: string): string => SOURCE_LABELS[source] ?? '관제 서버';

/** 세지 못한 까닭. 콜론 뒤에는 모르는 칸 이름이나 답하지 않은 서비스가 온다 */
export function unavailableText(reason: string): string {
  const [code = '', ...rest] = reason.split(':');
  const about = rest.join(':');
  if (code === 'input-unavailable') return `${valueLabel(about)} 값을 몰라 계산하지 못했습니다`;
  if (code === 'input-zero') return `${valueLabel(about)} 값이 0이라 계산하지 못했습니다`;
  if (code === 'receiver-timeout') return `${sourceText(about)} 서버가 제때 답하지 않았습니다`;
  if (code === 'receiver-unavailable') return `${sourceText(about)} 서버에 닿지 못했습니다`;
  if (code === 'platform-scope-not-read' || code === 'platform-scope-not-counted') return '전체 회차 범위는 합쳐서 세지 않습니다';
  if (code === 'source-not-wired' || code === 'no-source') return '이 값을 세는 곳이 아직 없습니다';
  return '지금 읽지 못했습니다';
}

/** 가정 글에서 문서 자리와 [가정] 표시를 뺀다 */
export const assumptionText = (text: string): string =>
  text
    .replace(/\s*\((?:docs\/|queue-admission|CheckEventPgAssignment)[^()]*\)/g, '')
    .replace(/\s*\[가정\]/g, '')
    .replace(/payment-svc가/g, '결제 서버가');

const MINUTE_MS = 60_000;
const minutes = (ms: number): string => (ms % (60 * MINUTE_MS) === 0 ? `${ms / (60 * MINUTE_MS)}시간` : `${ms / MINUTE_MS}분`);
const people = (n: number): string => `${n.toLocaleString('ko-KR')}명`;
const LIMIT_TEXTS: Record<string, (value: number) => string> = {
  admissionTargetMax: (v) => `동시 입장 최대 ${people(v)}`,
  admissionTargetMin: (v) => `동시 입장 최소 ${people(v)}`,
  admissionPauseMs: (v) => `한 번에 최대 ${minutes(v)}`,
  blockMaxTtlMs: (v) => `차단은 최대 ${minutes(v)}`,
  blockMaxEntries: (v) => `대역과 통신망 번호를 합쳐 ${v}개까지`,
  logLevelMs: (v) => `${minutes(v)} 뒤 자동으로 돌아옴`,
  onsaleWindowBeforeMs: (v) => `판매 시작 ${minutes(v)} 전부터는 바꿀 수 없음`,
  onsaleWindowAfterMs: (v) => `판매 시작 ${minutes(v)} 뒤부터 바꿀 수 있음`,
};

/** 이름을 모르는 한계는 뺀다(막는 것은 서버이고 여기서는 알림일 뿐이다) */
export const limitTexts = (limits: readonly (readonly [string, number])[]): string[] => limits.flatMap(([key, value]) => LIMIT_TEXTS[key]?.(value) ?? []);
