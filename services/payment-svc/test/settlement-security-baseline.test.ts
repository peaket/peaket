// 정산 보안 추적 표(docs/security/asvs/settlement.md) 가운데 특정 기능 시험에 들어가지 않는 규칙.
import { fakeClock } from '@peaket/platform';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { HttpTossPayoutTransport, TossTransportError } from '../src/modules/settlement/adapters/http-toss-payout-transport.js';
import { settlementApprovalLog } from '../src/modules/settlement/index.js';
import { collectingLogger, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';
import { configOf, newKeys } from './support/toss-harness.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');
const REPO = resolve(import.meta.dirname, '..', '..', '..');
const doc = (path: string) => readFileSync(join(REPO, path), 'utf8');

let f: SettlementFlow | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

describe('HTTP 경계', () => {
  test('같은 이름의 쿼리가 겹치면 한 값을 골라 쓰지 않고 400이다 [ASVS v5.0.0-15.3.7]', async () => {
    f = await settlementFlow({ now: NOW });
    const headers = f.partnerHeaders('0193a200-0000-7000-8000-000000000001', 'partner_admin');
    const get = (query: string) => f!.svc.http.inject({ method: 'GET', url: `/v1/partner/product-settlements${query}`, headers });
    expect((await get('?limit=10')).statusCode).toBe(200);
    expect((await get('?limit=10&limit=20')).statusCode).toBe(400);
  });

  test.each(['/', '/v1/', '/v1/partner/', '/v1/partner/settlements/'])('%s는 하위 경로 목록을 보여 주지 않는다 [ASVS v5.0.0-13.4.3]', async (url) => {
    f = await settlementFlow({ now: NOW });
    const res = await f.svc.http.inject({ method: 'GET', url, headers: f.partnerHeaders('0193a200-0000-7000-8000-000000000001', 'partner_admin') });
    expect(res.statusCode).toBe(404);
    expect(res.payload).not.toMatch(/href=|settlement-exports|Index of/i);
  });
});

describe('로그', () => {
  test('밖에서 온 값에 형식 지정자와 줄바꿈이 있어도 글은 고정이고 값은 칸에 그대로 남는다 [ASVS v5.0.0-1.3.10]', () => {
    const { lines, logger } = collectingLogger(() => NOW);
    const hostile = '%s %j %d ${process.env}\n{"level":"fatal"}';
    const log = settlementApprovalLog(logger);
    log.rejected({ batchId: hostile, approvalId: hostile, reason: hostile, at: new Date(NOW) } as unknown as Parameters<typeof log.rejected>[0]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ event: 'payout_batch_approval_rejected', batchId: hostile, reason: hostile, msg: '지급 묶음 승인을 거절했다' });
  });
});

/** openssl로 만든 자체 서명 인증서(127.0.0.1, 하루) */
function selfSigned(): { cert: string; key: string } {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-payout-tls-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  const args = ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=t', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert];
  // Windows는 Git for Windows가 함께 설치한 openssl을 쓴다
  const candidates = ['openssl', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'];
  try {
    for (const [i, bin] of candidates.entries()) {
      try {
        execFileSync(bin, args, { stdio: 'pipe' });
        break;
      } catch (e) {
        if (i === candidates.length - 1) throw e;
      }
    }
    return { cert: readFileSync(cert, 'utf8'), key: readFileSync(key, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('결제사로 나가는 연결', () => {
  test('믿지 않는 인증서를 낸 서버에는 요청(시크릿 키)을 보내지 않는다 [ASVS v5.0.0-12.3.2]', async () => {
    let received = 0;
    const server = createServer(selfSigned(), (_req, res) => {
      received += 1;
      res.end('{}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const transport = new HttpTossPayoutTransport(configOf({ STANDARD: newKeys('STANDARD'), ESCROW: newKeys('ESCROW') }), {
        baseUrl: `https://127.0.0.1:${(server.address() as AddressInfo).port}`,
        clock: fakeClock({ now: NOW }),
      });
      await expect(transport.balance('STANDARD')).rejects.toBeInstanceOf(TossTransportError);
      expect(received).toBe(0);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe('정산의 보안 문서', () => {
  /** 정산 어댑터가 부르는 상대 이름 → 통신 목록(docs/api/guidelines.md §8)의 행 */
  const ROWS: Record<string, string | null> = {
    'tosspayments-payout': '토스페이먼츠 지급대행',
    'portone-platform': '포트원 플랫폼',
    // 내부 서비스는 architecture §3.2가 정한다
    'core-svc': null,
    'ops-svc': null,
    'identity-jwks': null,
  };

  test('정산이 부르는 바깥 서비스와 파트너가 주소를 주는 웹훅이 모두 통신 목록에 있다 [ASVS v5.0.0-13.1.1]', () => {
    const dir = join(import.meta.dirname, '..', 'src', 'modules', 'settlement', 'adapters');
    const providers = new Set(
      readdirSync(dir)
        .filter((n) => n.endsWith('.ts'))
        .flatMap((n) => [...readFileSync(join(dir, n), 'utf8').matchAll(/(?:provider: |PROVIDER = )'([^']+)'/g)].map((m) => m[1]!)),
    );
    expect(providers).toContain('tosspayments-payout');
    expect([...providers].filter((p) => !(p in ROWS))).toEqual([]);
    const guidelines = doc('docs/api/guidelines.md');
    for (const row of [...Object.values(ROWS).filter((r) => r !== null), '파트너 웹훅']) expect(guidelines).toMatch(new RegExp(`^\\| ${row}[ (]`, 'm'));
  });

  test('지급에 쓰는 비밀마다 주인·저장 위치·교체 주기가 키 목록에 있고, 보안 키는 결제사와 PEAKET 둘만 갖는다 [ASVS v5.0.0-11.1.1] [ASVS v5.0.0-13.1.4]', () => {
    const keys = doc('docs/security/secrets-and-keys.md');
    const header = keys.split('\n').find((l) => l.startsWith('| 이름 | 용도 |') && l.includes('순환 및 폐기 정책'));
    expect(header, '키 목록 머리').toBeDefined();
    const rotation = header!.split('|').findIndex((c) => c.includes('순환 및 폐기 정책'));
    for (const name of ['토스페이먼츠 시크릿 키', '토스페이먼츠 보안 키', '포트원 V2 API 시크릿']) {
      const row = keys.split('\n').find((l) => l.startsWith(`| ${name} |`));
      expect(row, name).toBeDefined();
      expect(row!.split('|')[rotation], name).toMatch(/\d+(년|개월|일)/);
    }
    expect(doc('docs/features/settlement.md')).toMatch(/^\| 키 교체 \| 보안 키는 1년마다, 그리고 노출이 의심될 때 바로 다시 발급한다/m);
  });
});
