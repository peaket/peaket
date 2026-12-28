// 명령 하나가 지나는 단계(d5 §7.3 ApprovalStepper): 사유 → 대상과 값 → 미리보기 → 재인증(위험 명령만) → 승인(2인 명령만) → 전파 확인.
// 승인이 없는 명령은 단계가 하나 줄어 번호가 당겨진다. 작성 판과 명령 상세가 같은 줄을 그린다.
import type { DryRunView } from '@/entities/command';
import type { CardState } from './card-state';
import { areParamsFilled, commandTypeOf, isReasonFilled, type CommandDraft } from './command-form';

export interface StepsView {
  steps: string[];
  /** 지금 단계(0부터). 모두 끝났으면 steps.length */
  current: number;
}

/** ack 대신 적용 판 번호로 확인하는 설정형 명령(control-tower §5) */
const SETTING_TYPES = new Set(['BOT_LEVEL', 'LOG_LEVEL', 'FEATURE_OFF', 'PG_ASSIGN']);

function stepsFor(type: string, needs: { reauth: boolean; approval: boolean }): string[] {
  return ['사유', '대상과 값', '미리보기', ...(needs.reauth ? ['재인증'] : []), ...(needs.approval ? ['승인'] : []), SETTING_TYPES.has(type) ? '적용 확인' : '전파 확인'];
}

/** 미리보기를 받기 전에 보일 단계. 받은 뒤에는 미리보기가 정한다 */
const TWO_PERSON = new Set<CommandDraft['kind']>(['BOT_LEVEL', 'PG_FALLBACK', 'ENTRY_DEGRADED', 'STATE_DEGRADED', 'STATE_MIRROR_FIXED', 'SOLD_OUT_STATIC']);
const ALONE_WITH_REAUTH = new Set<CommandDraft['kind']>(['KILL_SWITCH', 'AUTOMATION_STOP', 'PG_ENTRY_RELEASE']);

export function composeSteps(draft: CommandDraft, preview: DryRunView | null): StepsView {
  const approval = preview ? preview.approval === 'two' : TWO_PERSON.has(draft.kind);
  const steps = stepsFor(commandTypeOf(draft.kind), { reauth: preview ? preview.reauth : approval || ALONE_WITH_REAUTH.has(draft.kind), approval });
  if (!isReasonFilled(draft)) return { steps, current: 0 };
  if (!areParamsFilled(draft)) return { steps, current: 1 };
  return { steps, current: preview ? 3 : 2 };
}

/** 접수한 명령의 단계. 반려·되돌림·만료처럼 길을 벗어난 명령은 단계 줄을 그리지 않는다(null) */
export function commandSteps(type: string, dryRun: DryRunView | null, card: CardState): StepsView | null {
  const steps = stepsFor(type, { reauth: dryRun?.reauth ?? false, approval: dryRun?.approval === 'two' });
  switch (card.kind) {
    case 'pending-approval':
      return { steps, current: steps.indexOf('승인') };
    case 'propagating':
    case 'propagating-delayed':
    case 'failed':
    case 'outbox-waiting':
    case 'apply-checking':
    case 'apply-unconfirmed':
    case 'apply-unknown':
      return { steps, current: steps.length - 1 };
    case 'acked':
    case 'apply-confirmed':
      return { steps, current: steps.length };
    default:
      return null;
  }
}
