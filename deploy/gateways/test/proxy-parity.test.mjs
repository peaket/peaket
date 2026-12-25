// 프록시 설정 둘(peaket-proxy, gw-queue의 peaket-proxy-queue)은 손으로 같은 내용을 적은 사본이다. 한쪽만 고쳐 어긋나는 것을 막는다
// (BAT-055 RV-27). 정본: docs/infra.md §4.1. 실행: node --test deploy/gateways/test/proxy-parity.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseAllDocuments } from 'yaml';

const DIR = new URL('../', import.meta.url);
const proxies = readdirSync(DIR)
  .filter((f) => f.endsWith('.yaml'))
  .flatMap((f) => parseAllDocuments(readFileSync(new URL(f, DIR), 'utf8')).map((d) => d.toJS()))
  .filter((o) => o?.kind === 'EnvoyProxy');
const byName = (name) => {
  const p = proxies.find((x) => x.metadata.name === name);
  assert.ok(p, `EnvoyProxy ${name}가 없다`);
  return p.spec;
};
const envOf = (spec) => spec.provider?.kubernetes?.envoyDeployment?.container?.env ?? [];

test('두 프록시 설정이 필터 순서·환경 값·Lua 확인·접근 로그·추적을 같게 갖는다(RV-27)', () => {
  assert.deepEqual(proxies.map((p) => p.metadata.name).sort(), ['peaket-proxy', 'peaket-proxy-queue'], '프록시 설정이 늘면 이 시험에 더한다');
  const [common, queue] = [byName('peaket-proxy'), byName('peaket-proxy-queue')];
  assert.ok(common.filterOrder?.length > 0 && envOf(common).length > 0, '견줄 값이 있다');
  // 표본 비율만 일부러 다르다(대기열은 1,000건에 1건, 나머지는 전부. docs/observability.md §6)
  const plain = ({ telemetry: { tracing: { samplingRate: _r, samplingFraction: _f, customTags: _t, ...tracing }, ...telemetry }, ...spec }) => ({ ...spec, telemetry: { ...telemetry, tracing } });
  const strip = (spec) => ({ ...plain(spec), provider: undefined });
  assert.deepEqual(strip(queue), strip(common));
  // 대기열 프록시가 읽는 환경 값은 공통 것의 일부이고 받는 길(Secret·ConfigMap)이 같다
  const names = envOf(queue).map((e) => e.name);
  for (const need of ['PEAKET_ORIGIN_VERIFY', 'PEAKET_ORIGIN_VERIFY_PREVIOUS']) assert.ok(names.includes(need), need);
  assert.deepEqual(envOf(queue), envOf(common).filter((e) => names.includes(e.name)));
});

test('ADR-0561 두 프록시는 원본 확인 값(current)이 없으면 뜨지 않고, 교체 중 값(previous)은 없어도 뜬다', () => {
  for (const spec of [byName('peaket-proxy'), byName('peaket-proxy-queue')]) {
    const ref = (name) => envOf(spec).find((e) => e.name === name).valueFrom.secretKeyRef;
    assert.deepEqual(ref('PEAKET_ORIGIN_VERIFY'), { name: 'peaket-origin-verify', key: 'current' }, 'optional이면 확인하지 않는 채로 뜬다');
    assert.deepEqual(ref('PEAKET_ORIGIN_VERIFY_PREVIOUS'), { name: 'peaket-origin-verify', key: 'previous', optional: true });
  }
});
