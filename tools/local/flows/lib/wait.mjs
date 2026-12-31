// 조건 기다리기. 정해 둔 시간만큼 자는 대신, 바라는 값이 나올 때까지 되풀이해 본다.
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * probe가 값을 돌려줄 때까지 다시 부른다. 아직이면 undefined·null·false를 돌려준다. 던진 오류는 '아직'이 아니라 실패다.
 * @template T
 * @param {string} what 무엇을 기다리는가(시간이 다 됐을 때 오류 글에 싣는다)
 * @param {() => Promise<T | undefined | null | false>} probe
 * @param {{ timeoutMs?: number, everyMs?: number, detail?: () => unknown }} [o] detail은 시간이 다 됐을 때 마지막으로 본 값
 * @returns {Promise<T>}
 */
export async function waitFor(what, probe, { timeoutMs = 60_000, everyMs = 1_000, detail } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== null && value !== false) return value;
    if (Date.now() >= until) {
      const seen = detail === undefined ? '' : ` 마지막 값: ${JSON.stringify(detail())}`;
      throw new Error(`${what}: ${Math.round(timeoutMs / 1_000)}초 안에 되지 않았습니다.${seen}`);
    }
    await sleep(Math.min(everyMs, Math.max(0, until - Date.now())));
  }
}

/** 그 시각이 될 때까지 쉰다. 이미 지났으면 바로 돌아온다 */
export const waitUntilTime = (atMs) => sleep(Math.max(0, atMs - Date.now()));
