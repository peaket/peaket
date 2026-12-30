// 서버가 준 '걸린 자동 조치'(위젯 키 ops-auto-actions.list)를 화면 글로 바꾼다. 풀리는 조건은 docs/architecture.md §5 '상태가 남는 자동 조치와 끝내는 조건' 표를 따른다.
import type { OpsWidgetOpsAutoActionsList, OpsWidgetOpsAutoActionsListActionsItem } from '@peaket/api-client/model';
import type { LiveAutoAction } from '@/shared/model/live-host';

type ServerAction = OpsWidgetOpsAutoActionsListActionsItem;

interface ActionText {
  name: string;
  endCondition: string;
  /** 사람이 풀어야 끝나는가 */
  needsHuman?: boolean;
  detail?: (level: number) => string;
}

const TEXTS: Record<ServerAction['action'], ActionText> = {
  'budget-hold': { name: '동시 예매 인원 자동 늘리기 멈춤', endCondition: '운영자가 [동시 예매 인원] 명령으로 목표를 정하면 풀립니다', needsHuman: true },
  'payment-entry-pause': {
    name: '결제 신규 진입 정지',
    endCondition: '확인 호출이 3분 정상이면 새 결제의 5%만 받아 보고, 그 결제 20건이 정상이면 모두 엽니다. [장애 대응 전환] 명령으로 바로 열 수도 있습니다',
    detail: (stage) => (stage >= 2 ? '시험 재개 단계' : '확인 호출 단계'),
  },
  'pg-circuit-open': { name: '결제사 호출 차단', endCondition: '잠시 뒤 몇 건을 시험 삼아 보내 성공하면 저절로 풀립니다' },
  'pg-limit-lowered': { name: '결제사 요청 상한 낮춤', endCondition: '이 회차 동안 유지합니다', detail: (percent) => `처음 상한보다 ${Math.round(percent)}% 낮음` },
  'dependency-circuit-open': { name: '의존 서비스 호출 차단', endCondition: '잠시 뒤 몇 건을 시험 삼아 보내 성공하면 저절로 풀립니다' },
  'rt-fallback': { name: '실시간 표 대신 전체 숫자만 표시', endCondition: '실시간 표가 5초 안에 갱신되는 상태가 5분 이어지면 저절로 돌아옵니다' },
  'held-events': { name: '처리하지 못한 사건 보류', endCondition: '원인을 고친 뒤 엔지니어가 다시 넣습니다(RB-11)', needsHuman: true, detail: (count) => `${count.toLocaleString('ko-KR')}건` },
};

const TARGET_NAMES: Record<string, string> = { TOSS: '토스페이먼츠', PORTONE: '포트원' };

function toLive({ action, target, state, since, clearedAt, level }: ServerAction): LiveAutoAction {
  const { name, endCondition, needsHuman = false, detail } = TEXTS[action];
  return {
    name,
    endCondition,
    needsHuman,
    state: state === 'cleared' ? 'CLEARED' : 'ACTIVE',
    ...(target ? { target: TARGET_NAMES[target.toUpperCase()] ?? target } : {}),
    ...(since ? { startedAt: since } : {}),
    ...(clearedAt ? { endedAt: clearedAt } : {}),
    ...(detail && level !== null ? { detail: detail(level) } : {}),
  };
}

const RANK = (a: LiveAutoAction): number => (a.state === 'CLEARED' ? 2 : a.needsHuman ? 0 : 1);
/** 시작을 모르는 조치는 오래된 것으로 본다 */
const startOf = (a: LiveAutoAction): number => (a.startedAt ? Date.parse(a.startedAt) : 0);

/** 사람이 풀 것 → 저절로 풀리는 것 → 최근 풀린 것, 같은 칸에서는 오래된 것부터(d5 §7.2 '순서') */
export function liveAutoActionsOf({ actions }: Pick<OpsWidgetOpsAutoActionsList, 'actions'>): LiveAutoAction[] {
  // 이 화면보다 새 서버가 모르는 조치를 주면 이름을 지어내지 않고 뺀다
  return actions
    .filter(({ action }) => action in TEXTS)
    .map(toLive)
    .sort((a, b) => RANK(a) - RANK(b) || startOf(a) - startOf(b));
}
