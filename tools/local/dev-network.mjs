#!/usr/bin/env node
// 로컬 개발 서버에서 팬 계정 하나가 '의심스러운 네트워크'로 접속한 것처럼 만든다(SCR-009, C-T33). 로컬 전용이다.
// 운영은 접속한 통신망(집·휴대폰·데이터센터)을 엣지가 알려 주는데 로컬에는 엣지가 없어, 추가 검증으로 가는 길을 밟을 수 없었다.
// 게이트웨이 대역이 이 파일을 보고 그 계정의 대기열 요청에만 통신망 번호를 싣는다. 판정과 그 뒤의 화면은 모두 진짜다.
// 쓰는 법(로컬 서버 폴더에서):
//   node tools/local/dev-network.mjs jimin@example.test hosting   데이터센터에서 접속한 것으로 본다 → 추가 검증
//   node tools/local/dev-network.mjs jimin@example.test home      보통으로 되돌린다
//   node tools/local/dev-network.mjs                              지금 정해 둔 계정을 보인다
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lit, openStage } from './flows/lib/stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = '쓰는 법: node tools/local/dev-network.mjs [<팬 이메일이나 계정 ID> <hosting|home>]';
/** 데이터센터로 분류한 통신망 번호. 실제 사업자에게 나눠 주지 않는 문서용 번호라 진짜 접속과 섞이지 않는다 */
export const HOSTING_ASN = 64_496;
/** trust-svc·queue-svc·inv-ingest가 읽는 분류표. 셋이 같은 파일을 본다 */
export const LOCAL_ASN_TABLE = Object.freeze({ version: 'local-1', hosting: [HOSTING_ASN], proxy: [] });

export const networksFileOf = (serverRoot) => join(serverRoot, '.cache', 'peaket-dev', 'viewer-networks.json');
const readNetworks = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});

/** 계정 하나의 통신망을 정하고 바뀐 표를 돌려준다 @param {'hosting' | 'home'} network */
export function setNetwork(file, accountId, network) {
  const { [accountId]: _, ...others } = readNetworks(file);
  const next = network === 'hosting' ? { ...others, [accountId]: HOSTING_ASN } : others;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

function main() {
  const [who, network] = process.argv.slice(2);
  const file = networksFileOf(REPO);
  const stage = openStage(REPO);
  const nameOf = (where) => stage.rows('identity', `select id, email, nickname from account where kind = 'fan' and ${where}`);
  if (who === undefined) {
    const ids = Object.keys(readNetworks(file));
    if (ids.length === 0) return console.log('모든 팬이 보통 통신망입니다.');
    for (const a of nameOf(`id in (${ids.map(lit).join(', ')})`)) console.log(`데이터센터: ${a.nickname ?? ''} ${a.email ?? a.id}`);
    return undefined;
  }
  if (network !== 'hosting' && network !== 'home') throw new Error(USAGE);
  const found = nameOf(`(email = ${lit(who)} or id::text = ${lit(who)})`);
  if (found.length !== 1) throw new Error(`팬 계정을 하나로 찾지 못했습니다(${found.length}개): ${who}`);
  setNetwork(file, found[0].id, network);
  return console.log(network === 'hosting' ? `${who}의 다음 대기열 참여는 추가 검증으로 갑니다. 이미 줄을 섰으면 다시 참여해야 합니다.` : `${who}을(를) 보통 통신망으로 되돌렸습니다.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
