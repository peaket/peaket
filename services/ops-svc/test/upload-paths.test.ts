// 올린 파일의 이름이 저장 경로와 내려받는 이름에 들어가지 않는지 보는 시험(CLEANUP-ops 2026-12-24).
// 정본: docs/security/asvs/control-tower.md·forensic-replay.md 5.3.2·5.4.2, docs/features/control-tower.md §9.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { downloadFileName, objectKeyOf, sanitizeFileName } from '../src/modules/compliance/domain/compliance-document.js';

const OWNER = '0194f0aa-0000-7000-8000-000000000001';
const DOC = '0194f0aa-0000-7000-8000-000000000002';

describe('올린 파일의 경로와 이름', () => {
  test('UPPATH ① [ASVS v5.0.0-5.3.2] 법정 문서의 객체 키는 서버가 만든 ID뿐이고, 보낸 이름은 경로와 제어 문자를 뗀 메타데이터로만 남는다', () => {
    expect(objectKeyOf('NOTICE', OWNER, DOC)).toBe(`compliance/notices/${OWNER}/${DOC}`);
    expect(objectKeyOf.length).toBe(3);
    for (const [raw, clean] of [['../../etc/passwd', 'passwd'], ['C:\\temp\\공문.pdf', '공문.pdf'], ['a\u0000\r\nb.pdf', 'ab.pdf'], ['\u202efdp.exe', 'fdp.exe'], ['///', 'upload.pdf']] as const) expect(sanitizeFileName(raw), JSON.stringify(raw)).toBe(clean);
    expect(sanitizeFileName('가'.repeat(500))).toHaveLength(200);
  });

  test('UPPATH ② [ASVS v5.0.0-5.4.2] 내려받는 이름은 종류·문서 ID·날짜로 만든 ASCII다', () => {
    const name = downloadFileName({ documentId: DOC, kind: 'REQUEST_ORIGINAL' as never, mediaType: 'application/pdf', uploadedAtMs: Date.parse('2026-12-24T03:00:00.000Z') });
    expect(name).toMatch(/^[A-Za-z0-9-]+\.pdf$/);
    expect(name).toContain(DOC);
    expect(name).toContain('20261224');
  });

  test('UPPATH ③ [ASVS v5.0.0-5.3.2] 외부 게시물 수집본의 객체 키도 서버가 만든 ID와 확인한 형식으로만 만든다', () => {
    const text = readFileSync(fileURLToPath(new URL('../src/modules/investigations/application/fraud-evidence.ts', import.meta.url)), 'utf8');
    expect(text).toMatch(/const originalKeyOf = \(postId: string, ext: 'png' \| 'jpg' \| 'pdf'\): string => `captures\/\$\{postId\}\/original\.\$\{ext\}`;/);
    expect(text).toMatch(/const postId = randomUUID\(\);\s*const key = originalKeyOf\(postId, valid\.extension\);/);
    // 저장하는 자리는 모두 그 키를 쓴다
    expect([...text.matchAll(/captures\.(putQuarantine|promote)\((\w[\w.]*)/g)].map((m) => m[2])).toEqual(['key', 'post.captureKey']);
  });
});
