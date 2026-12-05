// 식별자 가림(F-09-6-t1, BOT-140, 시험 S441-04). 정본: ADR-0053 결정 1, ADR-0171 결정 1,
// docs/review/plans/F-09-6-t1.md T1-5, docs/observability.md §5 '이용자 식별값'·§8 허용 라벨.
// 가린 값은 로그에만 쓰고 지표 라벨에는 넣지 않는다. 원문 IP·ARN·경로는 어디에도 싣지 않는다.
const IPV4_RE = /^(?<a>\d{1,3})\.(?<b>\d{1,3})\.(?<c>\d{1,3})\.(?<d>\d{1,3})$/;
const IPV6_RE = /^[0-9a-f:]+$/i;

function ipv4Prefix(value: string): string | null {
  const m = IPV4_RE.exec(value);
  if (!m?.groups) return null;
  const octets = [m.groups.a, m.groups.b, m.groups.c, m.groups.d].map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
}

/** `::` 축약을 편 앞의 여섯 묶음까지 편다. 잘못된 꼴이면 null. */
function expandIpv6(value: string): string[] | null {
  if (!IPV6_RE.test(value)) return null;
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (fill < 0) return null;
  const groups = [...left, ...Array.from({ length: fill }, () => '0'), ...right];
  if (groups.length !== 8) return null;
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups;
}

/**
 * IPv4는 /24, IPv6는 /48로 가린다(계획 T1-5).
 * 읽을 수 없는 값은 원문을 되돌려 주지 않고 'unknown'으로 끝낸다.
 */
export function maskIp(value: string): string {
  const v4 = ipv4Prefix(value.trim());
  if (v4) return v4;
  const groups = expandIpv6(value.trim());
  if (!groups) return 'unknown';
  const prefix = groups.slice(0, 3).map((g) => g.replace(/^0+(?=.)/, '').toLowerCase());
  return `${prefix.join(':')}::/48`;
}

/** `webaclId` ARN에서 마지막 이름만 남긴다(예: queue-api). 계정 ID가 든 ARN은 버린다. */
export function webaclName(webaclId: unknown): string | undefined {
  if (typeof webaclId !== 'string') return undefined;
  const parts = webaclId.split('/');
  const index = parts.indexOf('webacl');
  const name = index >= 0 ? parts[index + 1] : undefined;
  return name && /^[a-z0-9-]+$/i.test(name) ? name : undefined;
}
