// ASN 목록을 읽는 자리. https 주소면 내려받고, 아니면 파일이다(로컬과 시험).
import { readFile } from 'node:fs/promises';
import { createExternalHttpClient } from '@peaket/platform';

const DOWNLOAD_TIMEOUT_MS = 30_000;
/** 번호 수만 줄이 넉넉히 들어가는 크기 [가정] */
const MAX_BYTES = 5_000_000;

export function asnListSource(location: string, fetchImpl?: typeof fetch): () => Promise<string> {
  if (!/^https?:/i.test(location)) return () => readFile(location, 'utf8');
  const url = new URL(location);
  if (url.protocol !== 'https:') throw new Error('ASN 목록은 https로만 받는다');
  const client = createExternalHttpClient({ provider: 'asn-list', baseUrl: url.origin, timeoutCapMs: DOWNLOAD_TIMEOUT_MS, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  return async () => {
    const res = await client.request({ method: 'GET', path: url.pathname as '/', query: Object.fromEntries(url.searchParams) });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new Error(`ASN 목록을 받지 못했다(HTTP ${res.status})`);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new Error('ASN 목록이 너무 크다');
      chunks.push(chunk);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  };
}
