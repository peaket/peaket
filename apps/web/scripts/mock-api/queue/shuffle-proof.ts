// 셔플 검증 화면(ADR-0232·0239)이 읽는 공시 기록. 커밋·비콘은 규격대로 맞는다.
// queueProof=normal은 결과 파일이 합성이라 머클 루트 대조가 일치로 나오지 않고, 그 밖의 값은 결과 파일까지 맞춘다(shuffledWorld)
import { createHash } from 'node:crypto';
import { EMERGENCY_BEACON_HEX, merkleRootHex, recomputeOrder } from '../../../src/_pages/shuffle-proof/model/recompute.ts';
import { sha256Hex } from './rules.ts';

const SEED_REVEAL_MS = 3_600_000;
const BEACON_MS = 3000;
/** 로비 구간의 참가자(토큰 해시). 검증 화면 ⑥에는 SHA-256("mock-proof-1")을 넣는다 */
const PARTICIPANTS = ['mock-proof-1', 'mock-proof-2', 'mock-proof-3', 'mock-proof-4'].map(sha256Hex);
/** 결과 파일을 고정 비콘으로 섞는 상태 */
const WITHOUT_BEACON = new Set(['emergency', 'disguised', 'invalid-emergency']);

const bytes = (hex: string) => Buffer.from(hex, 'hex');
const hashHex = (...parts: (string | Buffer)[]) => parts.reduce((h, part) => h.update(part), createHash('sha256')).digest('hex');
const seedOf = (group: string) => sha256Hex(`seed-${group}`);
/** drand 서명 자리는 16진 96자다(G1 48바이트, ADR-0239 결정 3) */
const signatureOf = (group: string) => sha256Hex(`sig-${group}`).repeat(2).slice(0, 96);
const beaconOf = (group: string) => hashHex(bytes(signatureOf(group)));

/** 규격대로 섞은 결과 파일과 머클 루트(재현 코드는 화면의 recompute.ts를 그대로 쓴다) */
async function shuffledWorld(eventId: string, mode: string) {
  const sortedTokens = [...PARTICIPANTS].sort();
  const rootHex = await merkleRootHex(sortedTokens);
  const beaconHex = WITHOUT_BEACON.has(mode) ? EMERGENCY_BEACON_HEX : beaconOf('lobby');
  const order: string[] = await recomputeOrder({ eventId, seedHex: seedOf('lobby'), beaconHex, sortedTokens, rootHex });
  return { rootHex, seqByToken: order.map((token, i): [string, number] => [token, i + 1]) };
}

/** 공시 상태에 맞춘 셔플 결과 파일 하나(내 참가 토큰은 들지 않는다) */
export async function provenShuffleResults(eventId: string, mode: string, prefix: string) {
  const { seqByToken } = await shuffledWorld(eventId, mode);
  return Object.fromEntries(seqByToken.filter(([token]) => token.startsWith(prefix)));
}

/** 셔플 검증 정보(openapi getQueueShuffleProof 200) */
export async function shuffleProof({ eventId, opensAt, now, mode }: { eventId: string; opensAt: number; now: number; mode: string }) {
  const lobby = disclosure({ eventId, opensAt, now, group: 'lobby', path: 'shuffle-results', fixedAt: opensAt });
  const batch = disclosure({ eventId, opensAt, now, group: 'batch', path: 'batch-results', fixedAt: opensAt + 2000 });
  if (mode !== 'normal' && lobby.merkleRoot !== undefined) Object.assign(lobby, { merkleRoot: (await shuffledWorld(eventId, mode)).rootHex, participantCount: PARTICIPANTS.length });
  return { eventId, opensAt: at(opensAt), seedRevealAt: at(opensAt + SEED_REVEAL_MS), lobby: asDisclosed(lobby, mode, opensAt), batch };
}

const at = (ms: number) => new Date(ms).toISOString();

type Disclosure = { round: number; merkleRoot?: string; beacon?: string; beaconSignature?: string } & Record<string, unknown>;

/** 구간 하나의 공시. 루트는 오픈 뒤, 비콘은 3초 뒤, 시드는 1시간 뒤에 나온다 */
function disclosure({ eventId, opensAt, now, group, path, fixedAt }: { eventId: string; opensAt: number; now: number; group: string; path: string; fixedAt: number }): Disclosure {
  return {
    chain: 'quicknet',
    algorithm: 'v1',
    fixedAt: at(fixedAt),
    resultPathPrefix: `/v1/queues/${eventId}/${path}/`,
    fileCount: 4096,
    commit: hashHex('PEAKET-shuffle-v1', eventId, bytes(seedOf(group))),
    committedAt: at(opensAt - 600_000),
    round: 8_000_000,
    roundAt: at(opensAt + BEACON_MS),
    ...(now >= opensAt ? { merkleRoot: sha256Hex(`root-${group}-${eventId}`), rootAt: at(opensAt + 1000), firstSeq: 1, participantCount: 1 } : {}),
    ...(now >= opensAt + BEACON_MS ? { beacon: beaconOf(group), beaconSignature: signatureOf(group), publishedAt: at(opensAt + BEACON_MS) } : {}),
    ...(now >= opensAt + SEED_REVEAL_MS ? { seed: seedOf(group), seedRevealedAt: at(opensAt + SEED_REVEAL_MS) } : {}),
  };
}

/** 옵션 queueProof대로 고친 공시. 비상 표시가 있는 구간에는 비콘 기록이 없다(ADR-0239 결정 11). 읽지 못한 비상 칸도 같다 */
function asDisclosed(group: Disclosure, mode: string, opensAt: number): Disclosure {
  const { beacon: _beacon, beaconSignature: _signature, ...withoutBeacon } = group;
  switch (mode) {
    case 'emergency':
      return { ...withoutBeacon, round: group.round, emergency: { at: at(opensAt + 70_000), reason: '비콘을 60초 넘게 받지 못해 RB-35 비상 셔플을 실행했습니다', stopReason: 'beacon', limitation: '이 경우 시드를 아는 내부자가 결과를 미리 알 수 있다' } };
    case 'disguised':
      return { ...group, beacon: EMERGENCY_BEACON_HEX, beaconSignature: Buffer.from('PEAKET-shuffle-v1-no-beacon', 'utf8').toString('hex') };
    case 'invalid-emergency':
      return { ...withoutBeacon, round: group.round, invalidDisclosures: ['emergency'] };
    case 'invalid-redisclosures':
      return { ...group, invalidDisclosures: ['redisclosures'] };
    case 'redisclosed':
      return { ...group, redisclosures: [{ at: at(opensAt - 300_000), previousRound: group.round - 20, round: group.round, reason: '오픈 시각이 바뀌어 라운드를 다시 공시했습니다' }] };
    default:
      return group;
  }
}
