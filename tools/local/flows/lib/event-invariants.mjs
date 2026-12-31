// 이 회차에 걸린 불변식을 고른 이름만 표에 적는다. 이름과 번호는 docs/verification.md §2.5와 같다.
import { checkInvariants } from './invariants.mjs';

export async function reportInvariants({ stage, results, simulator, event }, names) {
  const { results: all, own, truncated } = await checkInvariants(stage, event.eventId, await simulator.ledger());
  for (const [id, name] of Object.entries(names)) {
    const title = `불변식 ${id} ${name}`;
    if (all[id] === undefined || all[id] === 'SKIPPED') results.skip(title, '검사기가 건너뜀');
    else if (truncated.includes(id)) results.skip(title, '다른 회차의 위반이 많아 이 회차를 가려낼 수 없음');
    else results.check(title, own[id] === undefined, own[id] === undefined ? '이 회차의 위반 0' : JSON.stringify(own[id]));
  }
}
