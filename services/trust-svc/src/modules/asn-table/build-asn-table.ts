// ASN 분류표 만들기(docs/features/bot-defense.md §3.1, B-T7, ADR-0726).
// 데이터센터 목록과 프록시 목록을 읽어 분류표 한 판을 쓴다. 통신사 번호는 어느 목록에 있어도 뺀다: 한 주소를 많은 사람이 나눠 쓰기 때문이다.
// 목록이 비었거나 앞 판보다 크게 달라졌으면 받다 만 자료로 보고 쓰지 않는다. 읽는 쪽은 앞 판을 계속 쓴다.
import { type AsnTableStore, parseAsnTable } from '@peaket/platform';

const MAX_ASN = 4_294_967_295;
/** 하루 사이에 목록 크기가 이만큼 넘게 바뀌면 사람이 본다 [가정] */
const MAX_CHANGE_RATIO = 0.5;
const ENTRY = /^(?:AS)?(\d{1,10})$/i;

export class AsnListRejected extends Error {
  constructor(
    readonly list: 'hosting' | 'proxy',
    readonly reason: 'EMPTY' | 'MALFORMED' | 'CHANGED_TOO_MUCH',
  ) {
    super(`ASN 목록을 쓸 수 없다(${list}, ${reason})`);
    this.name = 'AsnListRejected';
  }
}

/** 한 줄에 번호 하나(`AS16509` 또는 `16509`). `#` 뒤는 설명이다 */
export function parseAsnList(list: 'hosting' | 'proxy', text: string): Set<number> {
  const numbers = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    const entry = line.split('#')[0]!.trim();
    if (entry === '') continue;
    const asn = Number(ENTRY.exec(entry)?.[1]);
    if (!(asn > 0 && asn <= MAX_ASN)) throw new AsnListRejected(list, 'MALFORMED');
    numbers.add(asn);
  }
  if (numbers.size === 0) throw new AsnListRejected(list, 'EMPTY');
  return numbers;
}

function assertNear(list: 'hosting' | 'proxy', next: number, before: number | undefined): void {
  if (before && Math.abs(next - before) / before > MAX_CHANGE_RATIO) throw new AsnListRejected(list, 'CHANGED_TOO_MUCH');
}

export interface BuildAsnTableDeps {
  lists: { hosting: () => Promise<string>; proxy: () => Promise<string> };
  /** 어느 목록에 있어도 '그 밖'으로 두는 통신사 번호 */
  carriers: ReadonlySet<number>;
  store: AsnTableStore;
  now: Date;
  /** 크게 달라진 목록을 사람이 확인하고 받아들일 때만 참이다 */
  acceptLargeChange?: boolean;
}

export async function buildAsnTable(d: BuildAsnTableDeps): Promise<{ version: string; hosting: number; proxy: number; carriersDropped: number }> {
  const hosting = parseAsnList('hosting', await d.lists.hosting());
  const proxy = parseAsnList('proxy', await d.lists.proxy());
  const beforeText = await d.store.read();
  const before = beforeText === undefined ? undefined : parseAsnTable(beforeText);
  const dropped = [...d.carriers].filter((asn) => hosting.has(asn) || proxy.has(asn));
  for (const asn of dropped) {
    hosting.delete(asn);
    proxy.delete(asn);
  }
  if (!d.acceptLargeChange) {
    assertNear('hosting', hosting.size, before?.hosting.size);
    assertNear('proxy', proxy.size, before?.proxy.size);
  }
  const sorted = (numbers: ReadonlySet<number>) => [...numbers].sort((a, b) => a - b);
  const builtAt = d.now.toISOString();
  const table = { version: builtAt.slice(0, 10), builtAt, hosting: sorted(hosting), proxy: sorted(proxy) };
  await d.store.write(`${JSON.stringify(table)}\n`);
  return { version: table.version, hosting: hosting.size, proxy: proxy.size, carriersDropped: dropped.length };
}
