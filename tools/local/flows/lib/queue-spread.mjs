// '몰릴 때 순번 나눠 주기'(관제 명령 6의 ENTRY_DEGRADED, ADR-0659)를 켜고 끄기, 켠 동안 줄 서기.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { reauthAdmin } from './admin.mjs';
import { waitFor } from './wait.mjs';

const MODE = 'ENTRY_DEGRADED';
/** 뒷정리를 못 하고 끝나도 이 시간이 지나면 스스로 꺼진다 */
const MODE_TTL_MS = 10 * 60_000;
/** 안 쓴 번호는 칸이 닫힌 뒤(20초)에 건너뛴다. 사람이 적으면 빈 번호가 많아 보통 줄보다 오래 걸린다 */
const TURN_TIMEOUT_MS = 240_000;
export const FAN_LIMIT = 20;

/** 켜져 있거나 승인을 기다리는 같은 명령의 수. 명령 목록 API에는 어느 모드인지가 없어 DB에서 본다 */
const spreadingCount = (stage) =>
  stage.rows('ops', `select count(*)::int as n from ops_command where type = 'DEGRADED_MODE' and params ->> 'mode' = '${MODE}' and state in ('PENDING_APPROVAL', 'APPROVED', 'DISPATCHED', 'ACKED') and (params ->> 'expiresAt')::timestamptz > now()`)[0].n;

/** 줄을 설 팬 수. 2명에서 20명까지 */
export function fanCountOf(value, fallback = 8) {
  if (value === undefined) return fallback;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 2 || count > FAN_LIMIT) throw new Error(`--fans는 2에서 ${FAN_LIMIT} 사이의 수입니다`);
  return count;
}

/** 두 번 넘게 나온 번호 */
export const repeatedNumbers = (numbers) => [...new Set(numbers.filter((n, i) => numbers.indexOf(n) !== i))];

/**
 * 순번 나눠 주기를 켠다. 총괄 책임자가 요청하고 다른 총괄 책임자가 승인한다. 이 명령은 한 회차가 아니라 서버 전체에 걸린다.
 * 이미 켜져 있으면 끌 때 남의 명령까지 끄게 되므로 던진다
 * @returns {Promise<{ command: object, turnOff: () => Promise<object> }>} turnOff는 여러 번 불러도 한 번만 끈다
 */
export async function turnOnSpread(stage, { requester, approver }) {
  if (spreadingCount(stage) > 0) throw new Error("'몰릴 때 순번 나눠 주기'가 이미 켜져 있거나 승인을 기다립니다. 관제에서 끝낸 뒤 다시 돌려 주세요");

  const post = async (admin, name, path, o = {}) => {
    const reauthToken = await reauthAdmin(stage, admin, 'OPS_COMMAND');
    return (await admin.client.call(name, `POST /v1/ops/commands${path}`, { ...o, headers: { 'x-reauth-token': reauthToken, ...o.headers } })).body;
  };
  const params = { mode: MODE, expiresAt: new Date(Date.now() + MODE_TTL_MS).toISOString() };
  const requested = await post(requester, '순번 나눠 주기 요청', '', { headers: { 'idempotency-key': randomUUID() }, body: { type: 'DEGRADED_MODE', reason: '흐름 시험', params }, expected: [201] });
  const command = await post(approver, '순번 나눠 주기 승인', `/${requested.commandId}/approvals`);
  let turningOff;
  const turnOff = () => (turningOff ??= post(requester, '순번 나눠 주기 끄기', `/${requested.commandId}/reversions`, { body: { reason: '흐름 시험이 끝남' } }));
  return { command, turnOff };
}

/** 대기 화면이 가진 것: 기기, 사전 검증 토큰, 진입 요청 번호. 새로고침해도 진입 요청 번호는 남는다 */
export class Waiter {
  entryRequestId = randomUUID();
  /** 엣지가 돌려보내며 기다리라고 한 초. 돌려보낸 만큼 쌓인다 */
  waits = [];

  constructor(fan, eventId) {
    this.fan = fan;
    this.eventId = eventId;
  }

  /** 줄을 선다. 503이면 알려 준 초만큼 기다렸다 같은 요청으로 다시 온다 */
  async enter() {
    this.entry = await waitFor(
      '대기열 진입',
      async () => {
        const answer = await this.#send([200, 201, 503]);
        if (answer.status !== 503) return answer.body;
        const seconds = Number(answer.headers.get('retry-after') ?? 1);
        this.waits.push(seconds);
        await sleep(seconds * 1_000);
        return undefined;
      },
      { timeoutMs: 60_000, everyMs: 100 },
    );
    return this.entry;
  }

  /** 새로고침: 사전 검증 토큰을 새로 받고 같은 진입 요청 번호로 다시 온다. 받은 대기표를 돌려준다 */
  async refresh() {
    return (await this.#send([200, 201])).body;
  }

  /** 끊겼다 돌아옴: 로그인 토큰까지 새로 받은 뒤 새로고침한다 */
  async reconnect() {
    await this.fan.client.call('로그인 이어 가기', 'POST /v1/identity/access-tokens');
    return this.refresh();
  }

  /** 다른 탭: 진입 요청 번호를 모르고 새로 줄을 서려 한다. 응답을 그대로 준다 */
  otherTab() {
    return this.#send([200, 201, 409], randomUUID());
  }

  /** 부르는 번호가 내 번호에 닿을 때까지 상태 파일을 본다 */
  waitForTurn() {
    let serving;
    const isCalled = async () => (serving = (await this.fan.client.call('대기 상태', `GET /v1/queues/${this.eventId}/segment-states/${this.entry.segment}.json`)).body.serving) >= this.entry.seq;
    return waitFor('차례', isCalled, { timeoutMs: TURN_TIMEOUT_MS, detail: () => ({ serving, seq: this.entry.seq }) });
  }

  async #send(expected, entryRequestId = this.entryRequestId) {
    const { deviceId } = this.fan.person;
    const { body: checked } = await this.fan.client.call('사전 검증', `POST /v1/queues/${this.eventId}/pre-verifications`, { body: { deviceId }, expected: [201] });
    return this.fan.client.call('대기열 진입', `POST /v1/queues/${this.eventId}/entries`, { body: { preverifyToken: checked.preverifyToken, deviceId, entryRequestId }, expected });
  }
}
