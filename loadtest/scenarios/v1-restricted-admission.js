// Q-T59 ⑦ 제한된 계정 1%가 섞인 입장 확정 부하(docs/features/queue-admission.md Q-T59). 실행: node loadtest/run.mjs v1 restricted-admission …(loadtest/README.md)
// 정한 도착률로 입장 확정(route:admission)만 보낸다. 반복마다 다른 계정의 대기표 한 장을 쓰고 다시 쓰지 않는다(다시 쓰면 같은 자리를 다시 주는 값싼 길을 잰다).
// 대기표와 제한 사본은 실행 도구가 미리 만든다(runner/restricted-stage.mjs). 판정은 여기서 끝나지 않고 응답 수와 끝난 뒤 Redis 상태로 runner/restricted-admission.mjs가 정한다.
// 환경 값: EVENT_ID RATE WARM_S MAIN_S VUS TICKETS_FILE READS_COPY(1이면 사본을 읽는 판, 0이면 읽지 않는 기준선 판)(+ v1-common.js의 주소·신원)
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { SharedArray } from 'k6/data';
import { openPhases } from '../lib/model.mjs';
import { isRestricted, mainOffset, OUTCOMES, outcomeOf, ticketNeed } from '../lib/restricted-admission.mjs';
import { baseOptions } from './common.js';
import { emit, envInt, envStr, jsonOf, markScenarios, QUEUE_BASE, scenarioErrors, vcall, writeSummary } from './v1-common.js';

export { markEnd, markStart } from './v1-common.js';

const EVENT_ID = envStr('EVENT_ID');
const PLAN = { rate: envInt('RATE'), warmS: envInt('WARM_S'), mainS: envInt('MAIN_S') };
const VUS = envInt('VUS');
const READS_COPY = envInt('READS_COPY') === 1;
const MAIN_OFFSET = mainOffset(PLAN);

/** 번호 차례의 대기표. 한 벌만 메모리에 둔다. 모자라거나 번호가 어긋나면 시작하지 않는다 */
const tickets = new SharedArray('admissionTickets', () => {
  const rows = open(envStr('TICKETS_FILE')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (rows.length < ticketNeed(PLAN)) throw new Error(`대기표가 모자란다: ${rows.length} < ${ticketNeed(PLAN)}`);
  rows.forEach((r, k) => {
    if (r.i !== k || typeof r.ticket !== 'string') throw new Error(`대기표 파일의 ${k + 1}번째 줄이 틀렸다`);
  });
  return rows.map((r) => r.ticket);
});

const noTicket = new Counter('admission_no_ticket');
/** 계정 종류(open·restricted)마다 답의 수. 예열까지 센다(끝난 뒤 Redis 상태도 예열을 담는다) */
const answers = Object.fromEntries(['open', 'restricted'].map((acct) => [acct, Object.fromEntries(OUTCOMES.map((o) => [o, new Counter(`admission_${acct}_${o}`)]))]));

const phases = openPhases({ exec: 'admit', ...PLAN, startS: 0, preVUs: VUS, maxVUs: VUS });
export const options = baseOptions({ warm: phases.warm, main: phases.main, ...markScenarios(PLAN.warmS, PLAN.warmS + PLAN.mainS) }, ['admission']);
for (const acct of ['open', 'restricted']) {
  options.thresholds[`http_reqs{phase:main,acct:${acct}}`] = ['count>=0'];
  options.thresholds[`http_req_duration{phase:main,acct:${acct}}`] = ['max>=0'];
}

export function admit() {
  const i = (exec.scenario.name === 'main' ? MAIN_OFFSET : 0) + exec.scenario.iterationInTest;
  const ticket = tickets[i];
  if (ticket === undefined) {
    noTicket.add(1);
    scenarioErrors.add(1);
    return;
  }
  const acct = isRestricted(i) ? 'restricted' : 'open';
  const expected = acct === 'restricted' && READS_COPY ? 'restricted' : 'admitted';
  const r = vcall(QUEUE_BASE, 'POST', `/v1/queues/${EVENT_ID}/admission`, {
    i,
    route: 'admission',
    body: JSON.stringify({ queueTicket: ticket }),
    expected: [expected === 'restricted' ? 403 : 200],
    tags: { acct },
  });
  const body = jsonOf(r);
  const outcome = outcomeOf(r.status, body);
  answers[acct][outcome].add(1);
  // 제한 계정의 답은 모두, 그 밖은 뜻밖 답만 남긴다. 토큰과 대기표는 싣지 않는다
  if (acct === 'restricted' || outcome !== expected) emit({ kind: 'restricted_admission', i, acct, outcome, status: r.status, type: body?.type ?? body?.status ?? null });
}

export function handleSummary(data) {
  return writeSummary(data, PLAN.mainS);
}
