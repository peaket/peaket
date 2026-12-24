// 처리기의 허용 역할을 계약(docs/api/openapi.yaml의 x-peaket-roles)과 견준다.
// 정본: docs/security/authz-matrix.md §5.1 '서비스 가드의 시험은 이 칸에서 만든다', §5.5.
// 컨트롤러 파일을 모두 읽어 실제 @Roles 값을 꺼내므로, 새 처리기가 계약보다 넓은 역할을 받으면 여기서 실패한다.
import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, test } from 'vitest';

/** 플랫폼 @Roles가 쓰는 메타데이터 이름(packages/platform/src/auth.ts ROLES_METADATA). 이름이 바뀌면 역할이 모두 비어 실패한다 */
const ROLES_METADATA = 'peaket:roles';
type RolesPolicy = { roles: string[] };

const OPENAPI = readFileSync(new URL('../../../docs/api/openapi.yaml', import.meta.url), 'utf8');

/** 계약의 작업 → 허용 역할. 열쇠는 'POST /v1/a/{}' 꼴이다(경로 변수 이름은 견주지 않는다) */
function contractRoles(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let path = '';
  let method = '';
  for (const line of OPENAPI.split(/\r?\n/)) {
    if (/^\S/.test(line)) path = '';
    const p = /^ {2}(\/[^:\s]+):/.exec(line);
    if (p) [path, method] = [p[1]!.replace(/\{[^}]+\}/g, '{}'), ''];
    if (!path) continue;
    method = /^ {4}(get|post|put|patch|delete):/.exec(line)?.[1]?.toUpperCase() ?? method;
    const roles = /x-peaket-roles: \[([^\]]+)\]/.exec(line);
    if (method && roles) out.set(`${method} ${path}`, roles[1]!.split(',').map((r) => r.trim()).sort());
  }
  return out;
}

type Handler = { key: string; roles: string[] };

async function handlers(): Promise<Handler[]> {
  const src = new URL('../src/', import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.controller.ts'));
  const modules = await Promise.all(files.map((f) => import(new URL(f.replaceAll('\\', '/'), src).href) as Promise<Record<string, unknown>>));
  const controllers = new Set(modules.flatMap((m) => Object.values(m)).filter((v): v is new () => object => typeof v === 'function' && Reflect.hasMetadata(PATH_METADATA, v)));
  const out: Handler[] = [];
  for (const c of controllers) {
    const bases = [Reflect.getMetadata(PATH_METADATA, c) as string | string[]].flat();
    const whole = Reflect.getMetadata(ROLES_METADATA, c) as RolesPolicy | undefined;
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const fn = (c.prototype as Record<string, unknown>)[name];
      if (typeof fn !== 'function' || !Reflect.hasMetadata(METHOD_METADATA, fn)) continue;
      const policy = (Reflect.getMetadata(ROLES_METADATA, fn) as RolesPolicy | undefined) ?? whole;
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn) as number];
      for (const base of bases) {
        for (const sub of [Reflect.getMetadata(PATH_METADATA, fn) as string | string[]].flat()) {
          const path = `/${base}/${sub}`.replace(/\/+/g, '/').replace(/\/$/, '').replace(/:[A-Za-z]+/g, '{}');
          out.push({ key: `${method} ${path}`, roles: [...(policy?.roles ?? [])].sort() });
        }
      }
    }
  }
  return out;
}

/**
 * 가드가 신원을 판정할 수 없어 처리기가 스스로 자격을 보는 작업. 코드는 public이고 계약은 부르는 쪽 역할을 적는다.
 * 갱신 토큰(쿠키)과 기기 증명(DPoP)뿐이다. 여기에 없는 작업이 public이면 실패한다
 */
const SELF_CHECKED = new Set([
  'POST /v1/identity/access-tokens',
  'POST /v1/staff/identity/access-tokens',
  'POST /v1/partner/auth/access-tokens',
  'POST /v1/ops/auth/access-tokens',
  'POST /v1/scanner/device-authorizations',
  'POST /v1/scanner/token',
  'DELETE /v1/scanner/sessions/{}',
]);

describe('처리기의 허용 역할은 계약과 같다(authz-matrix §5.5)', async () => {
  const contract = contractRoles();
  const all = await handlers();
  const inContract = all.filter((h) => contract.has(h.key));

  test('AZ-T1 계약에 있는 identity 처리기는 x-peaket-roles와 같은 역할만 받는다', () => {
    expect(inContract.length).toBeGreaterThan(50);
    const wrong = inContract.filter((h) => !SELF_CHECKED.has(h.key) && h.roles.join() !== contract.get(h.key)!.join());
    expect(wrong.map((h) => ({ ...h, contract: contract.get(h.key) }))).toEqual([]);
  });

  test('AZ-T1 처리기가 스스로 자격을 보는 작업은 정한 일곱뿐이고 모두 public으로 적혀 있다', () => {
    expect(inContract.filter((h) => SELF_CHECKED.has(h.key)).map((h) => h.roles.join())).toEqual(Array(SELF_CHECKED.size).fill('public'));
  });

  test('AZ-T1 계약에 없는 /v1 처리기는 없다', () => {
    expect(all.filter((h) => h.key.includes(' /v1/') && !contract.has(h.key)).map((h) => h.key)).toEqual([]);
  });
});
