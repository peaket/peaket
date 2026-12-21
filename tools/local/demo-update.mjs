// 데모 무대에서 바뀐 워크로드만 다시 굽고 반영하는 빠른 경로의 계획(2026-12-18).
// 전체 demo는 이미지 14개 빌드·DB 마이그레이션·Secret·게이트웨이·시드까지 하므로 화면 하나를 고칠 때 느리다.
// demo-update는 고른 워크로드의 이미지만 빌드·적재하고 그 워크로드만 Helm으로 갱신·재시작한다.
// 같은 이미지를 쓰는 워크로드(core-svc·image-worker)는 함께 고른다.
import { DEMO_IMAGES, DEMO_TOOL_IMAGES } from './demo-images.mjs';
import { DEMO_IMAGES as DEMO_WORKLOAD_IMAGES, DEMO_WORKLOADS } from './demo-objects.mjs';

const REUSED_BUILD = Object.freeze({
  bundle: 'services/bundle/Dockerfile',
  'ops-svc': 'services/ops-svc/Dockerfile',
  'pg-simulator': 'services/pg-simulator/Dockerfile',
});

const WORKLOAD_NAMES = DEMO_WORKLOADS.map((w) => w.name);

/**
 * `demo-update <쉼표 목록> [--skip-build]`의 계획을 만든다.
 * @param {string[]} argv
 * @returns {{ skipBuild: boolean, names: string[], workloads: Array<{ name: string, namespace: string, port: number, replicas: number }>, builds: Array<{ type: 'image', entry: object } | { type: 'docker', dockerfile: string, image: string }>, images: string[] }}
 */
export function demoUpdatePlan(argv = []) {
  let skipBuild = false;
  let raw;
  for (const a of argv) {
    if (a === '--skip-build') skipBuild = true;
    else if (a === '--json') continue;
    else if (a.startsWith('-')) throw new Error(`demo-update의 모르는 인자: ${a}(쓰는 법: demo-update <워크로드 목록> [--skip-build])`);
    else if (raw !== undefined) throw new Error('demo-update는 워크로드 목록을 하나만 받는다');
    else raw = a;
  }
  const names = [...new Set(String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (names.length === 0) throw new Error(`demo-update에는 바꾼 워크로드 이름을 쉼표로 준다(쓸 수 있는 것: ${WORKLOAD_NAMES.join(', ')})`);
  for (const name of names) {
    if (!WORKLOAD_NAMES.includes(name)) throw new Error(`demo-update의 모르는 워크로드: ${name}(쓸 수 있는 것: ${WORKLOAD_NAMES.join(', ')})`);
  }

  /** @type {Map<string, { type: 'image', entry: object } | { type: 'docker', dockerfile: string, image: string }>} */
  const buildByImage = new Map();
  const addImage = (image) => {
    if (buildByImage.has(image)) return;
    const entry = [...DEMO_IMAGES, ...DEMO_TOOL_IMAGES].find((i) => i.image === image);
    if (entry) buildByImage.set(image, { type: 'image', entry });
    else if (REUSED_BUILD[image.split('/')[1]?.replace(':demo', '') ?? '']) {
      const workload = image.split('/')[1]?.replace(':demo', '');
      buildByImage.set(image, { type: 'docker', dockerfile: REUSED_BUILD[workload], image });
    } else throw new Error(`demo-update가 이미지의 빌드 방법을 모른다: ${image}`);
  };

  const selected = new Set(names);
  const imageOf = (name) => DEMO_WORKLOAD_IMAGES[name];
  // 고른 워크로드가 쓰는 이미지와 그 이미지를 함께 쓰는 워크로드를 더한다(core-svc·image-worker).
  for (const name of [...selected]) addImage(imageOf(name));
  for (const w of DEMO_WORKLOADS) {
    if ([...buildByImage.keys()].includes(imageOf(w.name))) selected.add(w.name);
  }
  const workloads = DEMO_WORKLOADS.filter((w) => selected.has(w.name));
  const builds = [...buildByImage.values()];
  const images = [...buildByImage.keys()];
  return { skipBuild, names: [...selected], workloads, builds, images };
}
