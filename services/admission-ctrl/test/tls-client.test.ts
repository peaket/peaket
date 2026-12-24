// admission-ctrl이 바깥으로 여는 TLS 연결(drand 중계·대기열 Redis·Prometheus)은 서버 인증서를 확인한다(docs/security/asvs/queue-admission.md 12.3.2).
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { externalBeaconHttp } from '../src/modules/batch/adapters/drand-http.js';

const SRC_DIRS = ['../src', '../../queue-svc/src', '../../../packages/platform/src'].map((d) => fileURLToPath(new URL(d, import.meta.url)));
const filesOf = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? filesOf(join(dir, n)) : n.endsWith('.ts') ? [join(dir, n)] : []));

/** 자체 서명 인증서(시험마다 새로 만든다). openssl이 없으면 null */
function selfSigned(): { key: string; cert: string } | null {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-tls-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('서버 인증서 확인', () => {
  const pair = selfSigned();
  test.skipIf(!pair)('[ASVS v5.0.0-12.3.2] 믿지 않는 인증서의 비콘 중계에는 요청을 보내지 않고 실패한다', async () => {
    let requests = 0;
    const server: Server = createServer(pair!, (_req, res) => {
      requests += 1;
      res.end('{}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const origin = `https://localhost:${(server.address() as AddressInfo).port}`;
      await expect(externalBeaconHttp([origin]).get(`${origin}/x`)).rejects.toThrow();
      expect(requests).toBe(0);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  test('[ASVS v5.0.0-12.3.2] 인증서 확인을 끄는 설정이 admission-ctrl·queue-svc·platform 원본에 없다', () => {
    const files = SRC_DIRS.flatMap(filesOf);
    expect(files.length).toBeGreaterThan(50);
    const off = files.filter((f) => /rejectUnauthorized:\s*(false|!1)|NODE_TLS_REJECT_UNAUTHORIZED|checkServerIdentity|insecureSkipVerify/i.test(readFileSync(f, 'utf8')));
    expect(off).toEqual([]);
  });
});
