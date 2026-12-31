// 흐름 스크립트가 함께 받는 인자. 흐름마다 다른 인자는 options에 이름과 읽는 법을 더한다.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

/**
 * `--server-root <폴더>`와 흐름이 더한 `--이름 값`·`--이름`을 읽는다.
 * @param {readonly string[]} argv
 * @param {Record<string, 'value' | 'flag'>} [options] 예: { event: 'value', 'keep-going': 'flag' }
 * @returns {{ ok: true, serverRoot: string, values: Record<string, string | true> } | { ok: false, message: string }}
 */
export function parseFlowArgs(argv, options = {}) {
  const known = { 'server-root': 'value', ...options };
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : '';
    if (!Object.hasOwn(known, name)) return { ok: false, message: `모르는 인자입니다: ${argv[i]}` };
    if (known[name] === 'flag') {
      values[name] = true;
      continue;
    }
    const value = argv[(i += 1)];
    if (value === undefined || value.startsWith('--')) return { ok: false, message: `--${name} 값이 없습니다` };
    values[name] = value;
  }
  const { 'server-root': serverRoot, ...rest } = values;
  return { ok: true, serverRoot: resolve(serverRoot ?? REPO), values: rest };
}
