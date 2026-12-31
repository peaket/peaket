// 팬 계정의 끝과 합치기: 탈퇴, 로그인 수단 잇기(다른 계정의 것이면 병합 제안), 병합 확정.
import { fileURLToPath } from 'node:url';
import { reauthFan } from './fan.mjs';
import { lit } from './stage.mjs';
import { waitFor } from './wait.mjs';

const IDENTITY_PROTO = fileURLToPath(new URL('../../../../docs/api/proto/peaket/identity/v1/identity.proto', import.meta.url));
/** 참여자가 늦으면 60초마다 도는 다시 하기가 탈퇴를 끝낸다 */
const WITHDRAWAL_TIMEOUT_MS = 4 * 60_000;

/** @param {{ reauthToken?: string, confirm?: boolean, expected: number[] }} o confirm은 남은 표의 취소를 확인했다는 뜻이다 */
export function withdraw(fan, { reauthToken, confirm = false, expected }) {
  return fan.client.call('탈퇴', 'DELETE /v1/identity/account', {
    headers: reauthToken === undefined ? {} : { 'x-reauth-token': reauthToken },
    body: confirm ? { confirmCancelUnusedTickets: true } : {},
    expected,
  });
}

export const accountRow = (stage, accountId) =>
  stage.rows('identity', `select status, merged_into_account_id as "mergedInto", nickname, email, phone, member_code as "memberCode", saved_booker_name as "bookerName" from account where id = ${lit(accountId)}`)[0];

export function waitForWithdrawn(stage, accountId) {
  let seen;
  return waitFor('탈퇴 완료', async () => (seen = accountRow(stage, accountId)?.status) === 'DELETED', { timeoutMs: WITHDRAWAL_TIMEOUT_MS, everyMs: 3_000, detail: () => seen });
}

/**
 * 표마다 이 계정의 줄 수. 0이 아닌 것만 돌려줘, 빈 객체면 남은 것이 없다
 * @param {readonly string[]} tables account_id 칸이 있는 표
 */
export function rowsLeft(stage, db, tables, accountId) {
  const counts = stage.rows(db, tables.map((t) => `select ${lit(t)} as name, count(*)::int as n from ${t} where account_id = ${lit(accountId)}`).join(' union all '));
  return Object.fromEntries(counts.filter((c) => c.n > 0).map((c) => [c.name, c.n]));
}

/** 끝난 세션으로는 토큰을 새로 받지 못한다. 401이면 로그아웃된 것이다 */
export const refreshStatus = async (fan) => (await fan.client.call('토큰 갱신', 'POST /v1/identity/access-tokens', { expected: [200, 204, 401, 403] })).status;

/**
 * 계정 설정의 '로그인 수단 추가'. 소셜 로그인을 마친 웹 서버가 부르는 gRPC와 같다
 * @returns {Promise<{ result: string, mergeProposalId?: string }>} 다른 계정의 것이면 병합 제안 번호가 온다
 */
export async function addLoginMethod(stage, fan, person) {
  const reauthToken = await reauthFan(stage, fan, 'LOGIN_METHOD_ADD');
  const [grpc, loader] = await Promise.all([import('@grpc/grpc-js'), import('@grpc/proto-loader')]);
  const definition = loader.loadSync(IDENTITY_PROTO, { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true });
  const { SessionService } = grpc.loadPackageDefinition(definition).peaket.identity.v1;
  const client = new SessionService(`127.0.0.1:${stage.env('identity').PEAKET_GRPC_PORT}`, grpc.credentials.createInsecure());
  try {
    const request = { session_id: fan.sessionId, account_id: fan.accountId, reauth_token: reauthToken, provider: `PROVIDER_${person.provider}`, provider_user_id: person.providerUserId };
    const answer = await new Promise((resolve, reject) => client.AddProvider(request, { deadline: Date.now() + 10_000 }, (err, value) => (err ? reject(err) : resolve(value))));
    return { result: answer.result.replace('ADD_PROVIDER_RESULT_', ''), ...(answer.merge_proposal_id ? { mergeProposalId: answer.merge_proposal_id } : {}) };
  } finally {
    client.close();
  }
}

export const mergeProposal = async (fan, proposalId) => (await fan.client.call('병합 제안', `GET /v1/identity/merge-proposals/${proposalId}`)).body;

export async function confirmMerge(stage, fan, proposalId, { expected = [202] } = {}) {
  const reauthToken = await reauthFan(stage, fan, 'ACCOUNT_MERGE');
  return fan.client.call('병합 확정', `POST /v1/identity/merge-proposals/${proposalId}/confirmation`, { headers: { 'x-reauth-token': reauthToken }, expected });
}
