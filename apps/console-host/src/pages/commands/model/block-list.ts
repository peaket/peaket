// 명령 4의 IP 대역·통신망 번호(ASN) 칸 검사. 규칙은 서버(ops-svc modules/commands/domain/block-ranges.ts)와 같고, 어디를 어떻게 고칠지 알려 준다.
// 서버가 다시 보므로 이 검사는 편의다.

export const splitList = (v: string): string[] => v.split(/[\s,]+/).filter(Boolean);

const ASN_MAX = 4_294_967_295;
const V4_BITS = 32;
const V6_BITS = 128;

interface Address {
  bits: typeof V4_BITS | typeof V6_BITS;
  value: bigint;
}

function ipv4Of(text: string): bigint | null {
  const parts = text.split('.');
  // '010'처럼 0으로 시작하는 수는 8진수로 읽는 프로그램이 있어 받지 않는다
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) return null;
  return parts.reduce((sum, p) => (sum << 8n) | BigInt(p), 0n);
}

/** 줄임(::)을 풀고 맞추는 일은 브라우저의 주소 해석에 맡긴다. 주소가 아니면 null */
function normalizedIpv6(text: string): string | null {
  if (!/^[0-9a-f:.]+$/i.test(text)) return null;
  try {
    return new URL(`http://[${text}]`).hostname.slice(1, -1);
  } catch {
    return null;
  }
}

function ipv6Of(text: string): bigint | null {
  const normalized = normalizedIpv6(text);
  if (normalized === null) return null;
  const [head, tail] = normalized.split('::');
  const groups = (s: string | undefined): string[] => (s ? s.split(':') : []);
  const front = groups(head);
  const back = groups(tail);
  const zeros = Array<string>(8 - front.length - back.length).fill('0');
  return [...front, ...zeros, ...back].reduce((sum, g) => (sum << 16n) | BigInt(`0x${g}`), 0n);
}

function addressOf(text: string): Address | null {
  const isV6 = text.includes(':');
  const value = isV6 ? ipv6Of(text) : ipv4Of(text);
  return value === null ? null : { bits: isV6 ? V6_BITS : V4_BITS, value };
}

function addressText({ bits, value }: Address): string {
  if (bits === V4_BITS) return [24n, 16n, 8n, 0n].map((shift) => (value >> shift) & 255n).join('.');
  const groups = Array.from({ length: 8 }, (_, i) => ((value >> BigInt(112 - i * 16)) & 0xffffn).toString(16)).join(':');
  return normalizedIpv6(groups) ?? groups;
}

function cidrProblem(item: string): string | null {
  const [addressPart = '', prefixPart, ...rest] = item.split('/');
  const address = addressOf(addressPart);
  if (address === null || rest.length > 0) return `'${item}': IP 대역이 아닙니다. 203.0.113.0/24처럼 적어 주세요`;
  if (prefixPart === undefined) return `'${item}' 뒤에 범위가 없습니다. 이 주소 하나만 막으려면 ${item}/${address.bits}로 적어 주세요`;
  const prefix = Number(prefixPart);
  if (!/^(0|[1-9]\d{0,2})$/.test(prefixPart) || prefix < 1 || prefix > address.bits) return `'${item}'의 / 뒤 숫자는 1~${address.bits}이어야 합니다`;
  const hostBits = BigInt(address.bits - prefix);
  const start = (address.value >> hostBits) << hostBits;
  if (start !== address.value) return `'${item}': 대역의 시작 주소가 아닙니다. ${addressText({ ...address, value: start })}/${prefix}로 적어 주세요`;
  return null;
}

/** 같은 대역을 두 번 적었는지는 글자가 아니라 주소로 본다(2001:DB8::/32와 2001:db8::/32) */
function cidrKey(item: string): string {
  const [addressPart = '', prefix = ''] = item.split('/');
  const address = addressOf(addressPart);
  return address ? `${addressText(address)}/${prefix}` : item;
}

function asnProblem(item: string): string | null {
  const digits = /^(?:AS)?(\d+)$/i.exec(item)?.[1];
  if (digits === undefined) return `'${item}': 통신망 번호가 아닙니다. 64500이나 AS64500처럼 적어 주세요`;
  const asn = Number(digits);
  return asn < 1 || asn > ASN_MAX ? `'${item}': 쓸 수 없는 번호입니다. 1~${ASN_MAX.toLocaleString('ko-KR')} 사이여야 합니다` : null;
}

function duplicateOf(items: readonly string[], keyOf: (item: string) => string): string[] {
  const seen = new Set<string>();
  const repeated = items.find((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
  return repeated === undefined ? [] : [`'${repeated}': 두 번 적었습니다. 하나를 지워 주세요`];
}

const problemsOf = (items: readonly string[], problem: (item: string) => string | null, keyOf: (item: string) => string): string[] => {
  const wrong = items.flatMap((item) => problem(item) ?? []);
  return wrong.length > 0 ? [...new Set(wrong)] : duplicateOf(items, keyOf);
};

const asnOf = (item: string): number => Number(item.replace(/^AS/i, ''));
/** 'AS64500'처럼 앞에 AS를 붙여 적어도 받는다 */
export const asnsOf = (text: string): number[] => splitList(text).map(asnOf);

/** 고칠 것의 목록. 비어 있으면 보낼 수 있는 모양이다(칸이 빈 것은 여기서 보지 않는다) */
export const cidrProblems = (text: string): string[] => problemsOf(splitList(text), cidrProblem, cidrKey);
export const asnProblems = (text: string): string[] => problemsOf(splitList(text), asnProblem, (item) => String(asnOf(item)));
