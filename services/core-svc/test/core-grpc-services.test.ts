// F-06-1 RECLASS 남은 몫 N-T23 ⑧: core 업무 gRPC 서버(PEAKET_GRPC_PORT, identity가 PEAKET_CORE_GRPC_URL로 부르는 포트)가
// 병합 통지 MergeNoticeService를 싣고, 서버 가로채기가 그 서비스의 내부 토큰을 먼저 보며, 실제로 싣는 정의가 목록과 다르면 시작하지 않는다.
// 정본: ADR-0421 결정 4(서비스마다 내부 gRPC 포트 하나, 병합 통지를 업무 포트에도 싣는다), docs/architecture.md §3.2,
//       계획 docs/review/plans/F-06-1.md §12.3 ④·§12.5(grpc-services.ts 이음매)·§12.7 AC-7.
// 목록은 새 이음매 src/grpc-services.ts, 서비스 이름은 main이 싣는 실제 정의(core.proto에서 만든 것)의 메서드 경로에서 꺼낸다.
// 포트는 열지 않는다(TA-V08). 시작 파일이 실제로 견주는지는 소스 경계로 본다(control-sync-wiring.test.ts와 같은 방식).
// C-T77 ①(F-03-8-src-b, 계획 docs/review/plans/F-03-8-src-b.md §4.2·§5 조립 줄, 감독 결정 T-3): 수사기관 자료 원천 AuthorityDataService도 업무 포트 목록에 있고
// 토큰 가로채기 목록에는 없다(처리기가 부르는 쪽을 PERMISSION_DENIED로 본다, F-03-8-src-a S-2). 시작 파일은 처리기에 core 내부 토큰을 넘긴다.
import { merchReturnService } from '../src/modules/shop/index.js';
import { readFileSync } from 'node:fs';
import type { ServiceDefinition } from '@grpc/grpc-js';
import { describe, expect, test } from 'vitest';
import { corePackage } from '../src/modules/catalog/index.js';
import { mergeNoticeServiceDefinition, notificationTemplateServiceDefinition, turnAlertServiceDefinition, withdrawalNoticeServiceDefinition } from '../src/modules/notify/index.js';
import { appealRecordService, reclaimAppealService, retentionHoldServiceDefinition, supportCaseServiceDefinition, supportViewServices } from '../src/modules/support/index.js';

/** 기준 트리에는 아직 없는 이음매(계획 §12.5). 시험마다 불러 없으면 그 시험이 그 까닭으로 실패한다 */
const loadGrpcServices = () => import('../src/grpc-services.js');
/** 수사기관 자료 원천 모듈(F-03-8-src-b). 기준 트리에는 없어 부르는 시험만 그 까닭으로 실패한다 */
const loadAuthority = () => import('../src/modules/authority-data/index.js');

const AUTHORITY_DATA = 'peaket.core.v1.AuthorityDataService';

const MERGE_NOTICE = 'peaket.core.v1.MergeNoticeService';
const WITHDRAWAL_NOTICE = 'peaket.core.v1.WithdrawalNoticeService';

/** gRPC 서비스 정의의 전체 이름: 메서드 경로 '/peaket.core.v1.X/Method'의 앞부분. 메서드마다 같아야 한다 */
function serviceNameOf(def: ServiceDefinition): string {
  const names = new Set(Object.values(def).map((m) => /^\/([^/]+)\/[^/]+$/.exec(m.path)?.[1] ?? ''));
  expect([...names]).toHaveLength(1);
  const [name] = [...names];
  expect(name).toMatch(/^peaket\.core\.v1\.[A-Za-z]+Service$/);
  return name ?? '';
}

/** main이 업무 gRPC 포트에 싣는 정의 열(src/main.ts의 업무 startGrpcServer services와 같은 출처) */
const businessDefinitions = async (): Promise<ServiceDefinition[]> => [
  corePackage().AccountMergeCheckService.service,
  corePackage().CatalogAdminService.service,
  supportCaseServiceDefinition(),
  notificationTemplateServiceDefinition(),
  mergeNoticeServiceDefinition(),
  turnAlertServiceDefinition(),
  withdrawalNoticeServiceDefinition(),
  retentionHoldServiceDefinition(),
  (await loadAuthority()).coreAuthorityPackage().AuthorityDataService.service,
  ...supportViewServices({ views: {} as never, restrictions: {} as never }).map((s) => s.definition),
  reclaimAppealService({ reclaims: {} as never }).definition,
  appealRecordService({ records: {} as never }).definition,
  merchReturnService({ returns: {} as never }).definition,
];

/** 주석을 뺀 시작 파일(주석 속 이름에 속지 않게). 줄 주석은 공백 뒤 // 부터 줄 끝까지 지운다(주소 글 'http://'는 남는다) */
const mainCode = (): string =>
  readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');

/** 이름(…) 호출마다 위치와 괄호 안 글. 글 안의 괄호는 세지 않는다 */
function callsOf(code: string, name: string): { index: number; args: string }[] {
  const out: { index: number; args: string }[] = [];
  const re = new RegExp(`(?<![\\w.$])${name}\\(`, 'g');
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 1;
    let i = m.index + m[0].length;
    let quote: string | null = null;
    for (; i < code.length && depth > 0; i += 1) {
      const ch = code[i]!;
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    }
    out.push({ index: m.index, args: code.slice(m.index + m[0].length, i - 1) });
  }
  return out;
}

describe('N-T23 ⑧ core 업무 gRPC 서버의 병합 통지(ADR-0421 결정 4)', () => {
  test('N-T23 ⑧ core 업무 gRPC 서버 목록과 내부 토큰 목록에 MergeNoticeService가 있고 실제로 싣는 정의가 목록과 다르면 시작하지 않는다', async () => {
    const m = await loadGrpcServices();
    // 업무 포트 목록: identity가 같은 주소로 부르는 병합 확인과 병합 통지가 함께 있고 겹치지 않는다
    expect(m.CORE_BUSINESS_GRPC_SERVICES).toContain(MERGE_NOTICE);
    expect(m.CORE_BUSINESS_GRPC_SERVICES).toContain('peaket.core.v1.AccountMergeCheckService');
    expect(new Set(m.CORE_BUSINESS_GRPC_SERVICES).size).toBe(m.CORE_BUSINESS_GRPC_SERVICES.length);
    // 내부 토큰을 서버 가로채기가 먼저 보는 목록: 병합 통지가 더해지고 이미 있던 둘은 그대로 남는다. 모두 업무 포트에 있는 서비스다
    expect(m.CORE_INTERNAL_TOKEN_GRPC_SERVICES).toEqual(expect.arrayContaining([MERGE_NOTICE, WITHDRAWAL_NOTICE, 'peaket.core.v1.SupportCaseService', 'peaket.core.v1.NotificationTemplateService']));
    for (const name of m.CORE_INTERNAL_TOKEN_GRPC_SERVICES) expect(m.CORE_BUSINESS_GRPC_SERVICES).toContain(name);

    // 목록은 main이 업무 포트에 싣는 실제 정의의 이름과 같다(이름을 틀리게 적으면 무대에서 시작 실패로 처음 알게 된다)
    const loaded = (await businessDefinitions()).map(serviceNameOf);
    expect([...m.CORE_BUSINESS_GRPC_SERVICES].sort()).toEqual([...loaded].sort());
    expect(() => m.assertCoreGrpcServices(loaded)).not.toThrow();
    // 싣는 정의가 목록과 다르면 던진다(시작 실패). 빠진 이름·남는 이름을 글에 싣는다
    expect(() => m.assertCoreGrpcServices(loaded.filter((n) => n !== MERGE_NOTICE))).toThrow(MERGE_NOTICE);
    expect(() => m.assertCoreGrpcServices([...loaded, 'peaket.core.v1.UnknownService'])).toThrow('peaket.core.v1.UnknownService');
  });

  test('N-T23 ⑧ core 시작 파일은 업무 gRPC 포트를 열기 전에 싣는 정의의 이름을 assertCoreGrpcServices로 견주고 내부 토큰 목록 상수를 쓴다', () => {
    const code = mainCode();
    const asserts = callsOf(code, 'assertCoreGrpcServices');
    expect(asserts, 'main.ts가 assertCoreGrpcServices를 한 번 불러야 한다').toHaveLength(1);
    const arg = asserts[0]!.args.trim();
    // 목록을 자기 자신과 견주거나 손으로 적은 이름 배열을 넘기면 실제로 싣는 정의를 보지 않는다
    expect(arg).not.toBe('CORE_BUSINESS_GRPC_SERVICES');
    expect(arg).not.toMatch(/^\[\s*['"`]/);
    const business = callsOf(code, 'startGrpcServer').filter((c) => c.args.includes('service.config.grpcPort'));
    expect(business, '업무 gRPC 포트(service.config.grpcPort)를 여는 startGrpcServer 호출').toHaveLength(1);
    expect(asserts[0]!.index).toBeLessThan(business[0]!.index);
    // 내부 토큰 목록은 상수로 넘긴다(가져오기 줄 밖에서 쓰인다)
    const body = code.replace(/^import\b[\s\S]*?\bfrom\s*['"][^'"]+['"];?/gm, '');
    expect(body.match(/\bCORE_INTERNAL_TOKEN_GRPC_SERVICES\b/g)?.length ?? 0).toBeGreaterThan(0);
  });
});

describe('C-T77 core 업무 gRPC 포트의 수사기관 자료 원천(F-03-8-src-b, 감독 결정 T-3)', () => {
  test('C-T77 ① core 업무 gRPC 목록에 AuthorityDataService가 있고 토큰 가로채기 목록에는 없으며(가로채기가 UNAUTHENTICATED로 먼저 끊지 않게) 실은 정의의 이름과 같다', async () => {
    const m = await loadGrpcServices();
    expect(m.CORE_BUSINESS_GRPC_SERVICES).toContain(AUTHORITY_DATA);
    expect(m.CORE_INTERNAL_TOKEN_GRPC_SERVICES).not.toContain(AUTHORITY_DATA);
    const def = (await loadAuthority()).coreAuthorityPackage().AuthorityDataService.service;
    expect(serviceNameOf(def)).toBe(AUTHORITY_DATA);
    expect(Object.values(def).map((x) => x.path).sort()).toEqual([`/${AUTHORITY_DATA}/CountAuthorityRows`, `/${AUTHORITY_DATA}/ExtractAuthorityRows`]);
  });

  test('C-T77 ① core 시작 파일은 수사기관 자료 처리기를 한 번 만들고 core 내부 토큰(PEAKET_INTERNAL_TOKEN)을 넘긴다', () => {
    const code = mainCode();
    const handlers = callsOf(code, 'authorityDataHandlers');
    expect(handlers, 'main.ts가 authorityDataHandlers를 한 번 불러야 한다').toHaveLength(1);
    // 처리기 선택지에 내부 토큰을 넘긴다(넘기지 않으면 운영 조립에서 틀린 토큰도 통과한다)
    expect(handlers[0]!.args).toMatch(/\binternalToken\b/);
    // core는 내부 토큰을 PEAKET_INTERNAL_TOKEN으로 받는다(T-3). 다른 서비스의 이름(PEAKET_INTERNAL_GRPC_TOKEN)을 읽지 않는다
    expect(code).toMatch(/\bPEAKET_INTERNAL_TOKEN\b/);
    expect(code).not.toMatch(/\bPEAKET_INTERNAL_GRPC_TOKEN\b/);
  });
});

test('메시가 core-svc 업무 포트에 허용한 gRPC 서비스는 모두 그 포트에 실린다(허용만 되고 서버에 없으면 부르는 쪽은 UNIMPLEMENTED를 받는다)', async () => {
  const mesh = readFileSync(new URL('../../../deploy/platform/mesh/port-allow.yaml', import.meta.url), 'utf8');
  const allowed = [...new Set([...mesh.matchAll(/peaket\.core\.v1\.\w+/g)].map((m) => m[0]))].sort();
  expect(allowed.length).toBeGreaterThan(5);
  // 계약(proto)에만 있고 부르는 코드도 받는 코드도 아직 없는 서비스. 만들면 여기서 지운다
  const contractOnly = ['peaket.core.v1.ReviewModerationService', 'peaket.core.v1.SaleReviewService'];
  const served = (await loadGrpcServices()).CORE_BUSINESS_GRPC_SERVICES;
  expect(allowed.filter((n) => !served.includes(n))).toEqual(contractOnly);
  // 전용 포트에만 열려 있던 두 서비스가 업무 포트 목록에 실린다
  expect(mainCode()).toMatch(/\.\.\.supportViewServices\(/);
});
