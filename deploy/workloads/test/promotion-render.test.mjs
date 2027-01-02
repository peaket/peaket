// 배포 단위마다 첫 승격 값(tools/ci/promote-plan.mjs)을 만들고, ArgoCD와 같은 값 파일로 차트를 렌더한다(ADR-0731).
// 배포 단위 값이 빠진 채 렌더되면 명령·포트·노드 배치가 차트 기본값으로 돌아가고, 처음 배포할 때에야 드러난다.
// 실행: node --test deploy/workloads/test/promotion-render.test.mjs (helm은 tools/local/tools.mjs가 고정 판으로 둔다)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { renderOverlay } from '../../../tools/ci/gitops-check.mjs';
import { applyPlan, promotionPlan } from '../../../tools/ci/promote-plan.mjs';
import { ensureTool } from '../../../tools/local/tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const helm = await ensureTool('helm');
const root = mkdtempSync(join(tmpdir(), 'promotion-render-'));
after(() => rmSync(root, { recursive: true, force: true }));
for (const dir of ['deploy/charts', 'deploy/workloads', 'deploy/platform/mesh']) cpSync(join(REPO, dir), join(root, dir), { recursive: true });

const units = readdirSync(join(root, 'deploy', 'workloads'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'test').map((d) => d.name);
const baseOf = (unit) => parse(readFileSync(join(root, 'deploy', 'workloads', unit, 'values.yaml'), 'utf8'));
const candidates = units.map((service) => ({ service, digest: `sha256:${'a'.repeat(64)}` }));
applyPlan(promotionPlan({ env: 'prod', tag: 'v9.9.9', candidates, root }), root);

test('DP-06 배포 단위마다 첫 승격 값이 그대로 렌더되고, 명령·노드 배치·네임스페이스가 배포 단위 값과 같다', () => {
  const rendered = new Map();
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    if (r.status !== 0) throw Object.assign(new Error(r.stderr), { stderr: r.stderr });
    rendered.set(args[1], { namespace: args[args.indexOf('--namespace') + 1], objects: parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean) });
    return r.stdout;
  };

  const { problems } = renderOverlay(root, 'prod', { helm, run });

  assert.deepEqual(problems, []);
  assert.deepEqual([...rendered.keys()].sort(), [...units].sort());
  for (const unit of units) {
    const base = baseOf(unit);
    const { namespace, objects } = rendered.get(unit);
    assert.equal(namespace, base.namespace, unit);
    // 출시에서 뺀 배포 단위(image-worker, ADR-0386)는 값에서 꺼 두어 파드가 없다
    if (base.service.enabled === false) continue;
    const workload = objects.find((o) => ['Deployment', 'Rollout'].includes(o.kind) && o.metadata.name === unit);
    assert.ok(workload, `${unit}: 서비스 파드가 없다`);
    const pod = workload.spec.template.spec;
    assert.deepEqual(pod.containers[0].command, base.service.command, `${unit}: 명령`);
    assert.deepEqual(pod.nodeSelector, base.service.nodeSelector, `${unit}: 노드 배치`);
    assert.match(pod.containers[0].image, /@sha256:a{64}$/, `${unit}: 이미지`);
  }
});
