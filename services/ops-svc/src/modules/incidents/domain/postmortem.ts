// 포스트모템 초안(docs/observability.md §5 '사후 분석', ADR-0078 결정 4, ADR-0704).
// 기록에서 아는 것은 채우고, 사람이 판단할 것은 칸만 둔다. 짐작한 원인을 적지 않는다.
import { cell, commandLabel, kstText, table, timelineTable, type TimelineLine } from '../../reports/index.js';
import type { DetectionPath, Incident } from './incident.js';

const PATH_TEXT: Readonly<Record<DetectionPath, string>> = { ALERT: '경보', HUMAN: '사람', EXTERNAL: '밖(고객·SNS·파트너)' };
const CAUSE_TYPES = '변경 · 외부 의존 · 내부 저장소와 메시징 · 용량과 포화 · 코드 결함 · 데이터 · 보안 · 운영 조작 · 기반 · 기타';
const BLANK = '(지휘관이 적습니다)';
const MINUTE_MS = 60_000;

const at = (ms: number): string => kstText(new Date(ms).toISOString());

/** 첫 경보부터 사람이 안 때까지. 경보가 나중이면 감시가 놓친 것이라 그렇게 적는다 */
function detectionLine(i: Incident): string {
  if (i.firstAlertAtMs === undefined) return '울린 경보가 없습니다. 감시가 놓친 일이면 경보를 더합니다.';
  if (i.firstAlertAtMs > i.noticedAtMs) return '경보가 사람보다 늦게 울렸습니다. 경보 조건을 다시 봅니다.';
  return `첫 경보부터 사람이 알 때까지 ${Math.round((i.noticedAtMs - i.firstAlertAtMs) / MINUTE_MS)}분입니다.`;
}

/** 쓴 명령마다 한 줄(요청 줄만 센다) */
function handleRows(timeline: readonly TimelineLine[]): string[][] {
  const seen = new Set<string>();
  const rows: string[][] = [];
  for (const line of timeline) {
    if (line.kind !== 'COMMAND' || line.commandId === undefined || seen.has(line.commandId)) continue;
    seen.add(line.commandId);
    rows.push([commandLabel(line.commandType), kstText(line.at), '']);
  }
  return rows;
}

export function postmortemDraftOf(i: Incident, eventName: string | undefined, timeline: readonly TimelineLine[]): string {
  const handles = handleRows(timeline);
  const lines = [
    `# 포스트모템 초안: ${cell(i.summary)}`, '',
    '이 글은 누구의 잘못인지 따지지 않습니다. 기록에서 아는 것은 채워져 있고, 나머지 칸은 지휘관이 적습니다. 일이 끝난 뒤 48시간 안에 마칩니다.', '',
    '## 요약', '',
    `- 공연 회차: ${cell(eventName ?? (i.eventId === null ? '한 회차에 걸리지 않은 일' : i.eventId))}`,
    `- 선언한 때: ${at(i.declaredAtMs)}`,
    `- 무슨 일이었나: ${cell(i.summary)}`,
    `- 끝난 때: ${BLANK}`, '',
    '## 알아챈 과정', '',
    `- 첫 증상: ${BLANK}`,
    `- 첫 경보: ${i.firstAlertAtMs === undefined ? '없음' : at(i.firstAlertAtMs)}`,
    `- 사람이 안 때: ${at(i.noticedAtMs)}`,
    `- 탐지 경로: ${PATH_TEXT[i.detectionPath]}`,
    `- ${detectionLine(i)}`, '',
    '## 영향', '',
    `- 영향을 받은 회차와 사람 수: ${BLANK}`,
    `- 허용 실패를 쓴 비율: ${BLANK}`,
    '- 28일 허용 실패의 20%를 넘게 썼으면 아래 후속 조치에 P0을 하나 이상 둡니다.', '',
    '## 원인', '',
    `- 주 원인 유형(하나): ${CAUSE_TYPES}`,
    `- 구성 요소: ${BLANK}`,
    `- 거든 원인(여럿): ${BLANK}`,
    `- 계기: ${BLANK}`, '',
    '## 쓴 손잡이', '',
    ...(handles.length > 0 ? table(['명령', '낸 때(KST)', '효과가 있었나'], handles) : ['그 시간에 낸 명령이 없습니다.', '']),
    `- 따른 런북: ${BLANK}`, '',
    '## 시간순 기록', '',
    ...(timeline.length > 0 ? timelineTable(timeline) : ['그 시간의 명령과 경보가 없습니다.', '']),
    '## 후속 조치', '',
    ...table(['할 일', '맡은 사람', 'GitHub 이슈', 'P0'], [['', '', '', '']]),
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}
