// 웹훅 HTTPS 발송기의 응답 상한 시험(OPS-06). 가짜 수신기로 Content-Length와 스트림 읽기 양쪽의 64KiB 상한을 본다.
import { describe, expect, test } from 'vitest';
import { HttpsWebhookTransport, WebhookTransportError } from '../src/modules/notify/adapters/https-transport.js';

const INPUT = { url: 'https://partner.example.com/hook', headers: {}, body: '{}' };
const lookup = async () => [{ address: '93.184.216.34', family: 4 }];

function streamed(chunks: readonly Uint8Array[], onCancel?: () => void): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    pull(c) {
      if (i < chunks.length) c.enqueue(chunks[i++]!);
      else c.close();
    },
    cancel() {
      onCancel?.();
    },
  });
}

const transport = (body: ReadableStream<Uint8Array> | null, contentLength?: string) =>
  new HttpsWebhookTransport({
    lookup,
    fetch: (async () => new Response(body, { status: 200, headers: contentLength === undefined ? {} : { 'content-length': contentLength } })) as typeof fetch,
  });

describe('V-T34 발송 때의 SSRF 막기', () => {
  test('V-T34 ② 등록 뒤 사설·메타데이터·IPv4 사상·전환 대역으로 바뀐 이름은 연결 전에 거부하고 요청이 0건이다 [ASVS v5.0.0-13.2.5]', async () => {
    let requests = 0;
    for (const address of ['169.254.169.254', '10.0.0.5', '::ffff:10.0.0.5', '64:ff9b::a9fe:a9fe', '2002:a9fe:a9fe::1', '2001:0:1::1', 'fd00::1', 'ff02::1', '0.0.0.0', '100.64.0.1']) {
      const t = new HttpsWebhookTransport({
        lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address, family: address.includes(':') ? 6 : 4 }],
        fetch: (async () => {
          requests += 1;
          return new Response(null, { status: 200 });
        }) as typeof fetch,
      });
      await expect(t.send(INPUT), address).rejects.toBeInstanceOf(WebhookTransportError);
    }
    expect(requests).toBe(0);
  });

  test('V-T34 ③ 302로 내부 주소를 가리켜도 따라가지 않고 그 상태를 돌려준다 [ASVS v5.0.0-15.3.2]', async () => {
    const urls: string[] = [];
    const t = new HttpsWebhookTransport({
      lookup,
      fetch: (async (url: URL | string, init?: RequestInit) => {
        urls.push(`${init?.redirect} ${String(url)}`);
        return new Response(null, { status: 302, headers: { location: 'https://10.0.0.5/' } });
      }) as typeof fetch,
    });
    await expect(t.send(INPUT)).resolves.toEqual({ status: 302 });
    expect(urls).toEqual(['manual https://partner.example.com/hook']);
  });

  test('V-T34 응답을 받지 못한 까닭을 원문 대신 분류로 남긴다', async () => {
    const failing = (cause: { code: string }) =>
      new HttpsWebhookTransport({ lookup, fetch: (async () => Promise.reject(new TypeError('fetch failed', { cause }))) as typeof fetch });
    await expect(failing({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }).send(INPUT)).rejects.toMatchObject({ code: 'TLS' });
    await expect(failing({ code: 'ECONNREFUSED' }).send(INPUT)).rejects.toMatchObject({ code: 'CONNECTION' });
    const unknownName = new HttpsWebhookTransport({ lookup: async () => Promise.reject(Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })), fetch: (async () => new Response(null)) as typeof fetch });
    await expect(unknownName.send(INPUT)).rejects.toMatchObject({ code: 'DNS_FAILED' });
  });

  test('V-T34 ④ 응답이 64KiB를 넘거나 10초 안에 오지 않으면 끊는다 [ASVS v5.0.0-15.2.2]', async () => {
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array(1024)) });
    await expect(transport(endless).send(INPUT)).rejects.toThrow('64KiB');
    // AbortSignal.timeout은 가짜 시계를 따르지 않아, 전송기가 건 시간 상한 값을 가로채 확인하고 바로 끊는다
    const caps: number[] = [];
    const real = AbortSignal.timeout;
    AbortSignal.timeout = (ms) => {
      caps.push(ms);
      return real.call(AbortSignal, 1);
    };
    try {
      const silent = new HttpsWebhookTransport({
        lookup,
        fetch: ((_url: URL | string, init?: RequestInit) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))) as typeof fetch,
      });
      await expect(silent.send(INPUT)).rejects.toMatchObject({ code: 'TIMEOUT' });
    } finally {
      AbortSignal.timeout = real;
    }
    expect(caps).toEqual([10_000]);
  });
});

describe('OPS-06 웹훅 응답 상한', () => {
  test('Content-Length가 64KiB를 넘으면 본문을 읽지 않고 연결을 끊고 실패한다', async () => {
    let cancelled = false;
    const t = transport(streamed([new Uint8Array(1)], () => (cancelled = true)), String(64 * 1024 + 1));
    await expect(t.send(INPUT)).rejects.toBeInstanceOf(WebhookTransportError);
    expect(cancelled).toBe(true);
  });

  test('Content-Length가 없어도 스트림이 64KiB를 넘으면 끊고 실패한다', async () => {
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const t = transport(endless);
    await expect(t.send(INPUT)).rejects.toBeInstanceOf(WebhookTransportError);
    expect(cancelled).toBe(true);
  });

  test('Content-Length가 작다고 속여도 실제 스트림이 넘으면 실패한다', async () => {
    const chunks = Array.from({ length: 65 }, () => new Uint8Array(1024));
    const t = transport(streamed(chunks), '1024');
    await expect(t.send(INPUT)).rejects.toBeInstanceOf(WebhookTransportError);
  });

  test('64KiB 이하 응답은 상태를 돌려준다', async () => {
    const t = transport(streamed([new Uint8Array(1024)]), '1024');
    await expect(t.send(INPUT)).resolves.toEqual({ status: 200 });
  });
});
