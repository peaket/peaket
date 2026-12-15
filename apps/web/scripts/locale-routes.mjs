#!/usr/bin/env node
// 로케일 접두 화면의 경로 파일을 만든다(ADR-0461). 한국어 경로 파일((cached)·(request))을 그대로 다시 내보내고 제목만 그 언어로 바꾼다.
// 목록은 src/shared/i18n/locale-routes.ts의 LOCALE_PATTERNS 하나다. 공연 상세와 로그인은 로케일을 따로 받으므로 손으로 쓴 파일을 둔다.
// 쓰는 법: node scripts/locale-routes.mjs --write | --check(다르면 exit 1)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCALE_PATTERNS } from '../src/shared/i18n/locale-routes.ts';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'app');
export const HANDWRITTEN = new Set(['/events/[id]', '/login']);

/** 만들 파일: 경로 → 내용 */
export function localeRouteFiles(app = APP) {
  const out = new Map();
  for (const pattern of LOCALE_PATTERNS) {
    if (HANDWRITTEN.has(pattern)) continue;
    const group = ['cached', 'request'].find((g) => existsSync(join(app, `(${g})`, pattern, 'page.tsx')));
    if (!group) throw new Error(`한국어 경로 파일이 없다: ${pattern}`);
    const source = join(app, `(${group})`, pattern);
    const target = join(app, `(${group}-intl)`, '[locale]', pattern);
    const from = `${relative(target, source).split('\\').join('/')}/page`;
    const text = readFileSync(join(source, 'page.tsx'), 'utf8');
    const meta = /\bgenerateMetadata\b/.test(text) ? 'generateMetadata' : 'metadata';
    const lines = [
      '// scripts/locale-routes.mjs가 만든 파일이다. 손으로 고치지 않는다.',
      `import { ${meta} as base } from '${from}';`,
      "import { localizedMetadata } from '@/shared/i18n/metadata';",
      '',
      `export { default } from '${from}';`,
      `export const generateMetadata = localizedMetadata('${pattern}', base);`,
      ...(/\binstant\b/.test(text) ? ['export const instant = false;'] : []),
    ];
    out.set(join(target, 'page.tsx'), `${lines.join('\n')}\n`);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes('--write');
  const stale = [...localeRouteFiles()].filter(([file, text]) => !existsSync(file) || readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== text);
  if (write) {
    for (const [file, text] of stale) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    console.log(`로케일 경로 파일 ${stale.length}개를 썼다`);
  } else if (stale.length > 0) {
    console.error(`로케일 경로 파일이 낡았다(node scripts/locale-routes.mjs --write): ${stale.map(([f]) => relative(APP, f)).join(', ')}`);
    process.exit(1);
  }
}
