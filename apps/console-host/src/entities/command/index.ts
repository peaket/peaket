// 운영 명령(control-tower §3). 이름표·매개변수·실행 전 모의는 명령 화면(SCR-030)과 감사 화면(SCR-031)이 함께 쓴다.
export { COMMAND_STATES, COMMAND_TYPES, commandTitleOf, roleLabel, stateLabel, stateTone, typeLabel, type CommandStateValue } from './model/labels';
export { BOT_LEVEL_LABELS, FEATURE_LABELS, LOG_SERVICE_LABELS, PG_LABELS, REASSESS_LABELS, paramRowsOf, type ParamRow } from './model/params';
export { dryRunView, type DryRunView, type RawDryRun } from './model/dry-run';
export { CommandParams } from './ui/CommandParams';
export { DryRunPanel } from './ui/DryRunPanel';

/** 위 상태 바와 휴대폰 탭의 '내 승인 대기'가 가리키는 곳. 승인할 명령이 하나면 그 명령을, 여럿이면 목록을 연다(SCR-030). 휴대폰 탭 주소는 shared/config/nav.ts에 있다 */
export const MY_APPROVALS_HREF = '/commands?view=approvals';
