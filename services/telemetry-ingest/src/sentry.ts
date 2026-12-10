// /_t/err의 Sentry 봉투 검사(계획 docs/review/plans/F-01-12-local.md §4, §8.5, ADR-0439).
// 봉투는 첫 줄 머리 JSON, 이어 붙는 항목 머리 JSON·길이·본문이다. 본문은 읽지 않고 형식만 본다(저장·전달·로그 없음).
import { Buffer } from 'node:buffer';

interface EnvelopeLine {
  line: string;
  next: number;
}

/** pos에서 다음 줄바꿈까지. 줄바꿈이 없으면 undefined */
function readLine(buf: Buffer, pos: number): EnvelopeLine | undefined {
  const nl = buf.indexOf(0x0a, pos);
  if (nl < 0) return undefined;
  return { line: buf.subarray(pos, nl).toString('utf8'), next: nl + 1 };
}

function jsonObject(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sentry 봉투 형식인가. 항목이 하나 이상이고, 항목 머리가 JSON 객체이며, length가 있으면 본문 바이트 수와 같아야 한다.
 * length가 없는 항목은 남은 본문 전부를 쓴다(Sentry 봉투 규칙).
 */
export function isSentryEnvelope(text: string): boolean {
  const buf = Buffer.from(text, 'utf8');
  const head = readLine(buf, 0);
  if (!head || !jsonObject(head.line)) return false;

  let pos = head.next;
  let items = 0;
  while (pos < buf.length) {
    // 항목 사이의 빈 줄은 건너뛴다(끝의 줄바꿈 포함)
    if (buf[pos] === 0x0a) {
      pos += 1;
      continue;
    }
    const item = readLine(buf, pos);
    if (!item) return false;
    const meta = jsonObject(item.line);
    if (!meta) return false;
    const length = meta.length;
    if (length !== undefined && (typeof length !== 'number' || !Number.isInteger(length) || length < 0)) return false;
    const size = length ?? buf.length - item.next;
    if (item.next + size > buf.length) return false;
    pos = item.next + size;
    items += 1;
  }
  return items > 0;
}
