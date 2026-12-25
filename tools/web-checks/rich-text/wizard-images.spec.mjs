// 위저드 1단계 포스터·상세 이미지(CMP-069 제어형, ADR-0257 결정 4, 두 칸으로 나눔은 ADR-0507) 재현 시험. FE-T41과 같은 파트너 빌드·서버(/events/new)를 쓴다.
// 브라우저에서만 드러나는 초점 결함을 본다: 줄을 [위로]·[아래로]로 옮긴 뒤 다른 칸에 글자를 치면 초점이 옮기기 버튼으로 끌려가지 않아야 한다.
import { deflateSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { test } from './session-test.mjs';

const DRAFT_KEY = 'peaket.partner.wizard-draft.v1';

/** 이미지 칸 하나('포스터'나 '상세 이미지')와 그 줄들 */
function slotOf(page, name) {
  const slot = page.locator('#w-images').getByRole('group', { name: new RegExp(`^${name}`) });
  return { slot, rows: slot.locator('ol > li') };
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** 디코딩되는 회색 PNG(w×h) */
function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  const raw = Buffer.alloc((w + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('HOT-190 상세 이미지 줄을 [위로]로 옮긴 뒤 공연명을 치면 초점이 공연명에 남고 줄 차례가 바뀌지 않는다', async ({ page }) => {
  await page.goto('/events/new');
  await page.locator('#w-title').waitFor();
  await page.evaluate((k) => localStorage.removeItem(k), DRAFT_KEY);
  await page.reload();
  const poster = slotOf(page, '포스터');
  const { slot, rows } = slotOf(page, '상세 이미지');
  await slot.locator('input[type=file][multiple]').setInputFiles([
    { name: 'first.png', mimeType: 'image/png', buffer: png(900, 1300) },
    { name: 'second.png', mimeType: 'image/png', buffer: png(900, 1300) },
  ]);
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'second.png 위로 이동' }).click();
  await expect(rows.nth(0)).toContainText('second.png');
  // 상세 칸의 맨 위 줄도 포스터가 아니다(WI-09)
  await expect(rows.nth(0)).not.toContainText('포스터');
  await expect(poster.rows).toHaveCount(0);
  // 옮긴 줄의 버튼에 초점이 있는 것은 맞다(옮긴 뒤 한 번)
  await expect(page.getByRole('button', { name: 'second.png 아래로 이동' })).toBeFocused();

  const title = page.locator('#w-title');
  await title.click();
  await page.keyboard.type('Winter Show A');
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Winter Show A');
  await expect(rows.nth(0)).toContainText('second.png');
  await expect(rows.nth(1)).toContainText('first.png');

  // 대체 텍스트 칸도 같다(치는 동안 초점이 버튼으로 가지 않는다)
  const alt = rows.nth(1).getByRole('textbox');
  await alt.click();
  await page.keyboard.type('Cast list');
  await expect(alt).toBeFocused();
  await expect(alt).toHaveValue('Cast list');
  await expect(rows.nth(0)).toContainText('second.png');
});

/** 두 칸으로 나누기 전의 임시저장 값: 종류가 없는 이미지 줄 n개(파일 없음). 첫 줄을 포스터로, 나머지를 상세로 읽는다(WI-09) */
function draftWith(n) {
  const images = Array.from({ length: n }, (_, i) => ({ key: `k${i}`, alt: `글 ${i}` }));
  const draft = { title: '', genre: '', ageRating: '', runningMinutes: '', place: null, artists: [], aliases: [], producer: '', notice: '', description: null, images, rounds: [{ key: 'r1', openAt: '', lobbyMinutes: 10, entryOpensAt: '', startsAt: '', endsAt: '', reentryAllowed: false }], queueOrder: 'HYBRID', seatAssignment: 'PICK', perPersonLimit: 4 };
  return JSON.stringify({ v: 1, draft });
}

test('HOT-190 복원한 줄이 11개(포스터 1·상세 10)여도 줄마다 [파일 고르기]로 그 줄만 채우고 대체 텍스트는 그 줄에 남는다', async ({ page }) => {
  await page.goto('/events/new');
  await page.locator('#w-title').waitFor();
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [DRAFT_KEY, draftWith(11)]);
  await page.reload();
  const poster = slotOf(page, '포스터');
  const { slot, rows } = slotOf(page, '상세 이미지');
  await expect(poster.rows).toHaveCount(1);
  await expect(rows).toHaveCount(10);
  // 두 칸 다 찼다
  for (const s of [poster.slot, slot]) await expect(s.getByRole('button', { name: '파일 선택' })).toBeDisabled();
  /** 그 줄의 [파일 고르기]로 한 장을 고른다 */
  const refill = async (row, name, file) => {
    const pick = row.getByRole('button', { name });
    await expect(pick).toBeEnabled();
    const chooser = page.waitForEvent('filechooser');
    await pick.click();
    await (await chooser).setFiles(file);
  };
  // 상세 둘째 줄은 옛 목록의 셋째 줄이다. 가로형이라 상세로는 맞다
  await refill(rows.nth(1), '2번째 이미지 파일 고르기', { name: 'third.png', mimeType: 'image/png', buffer: png(1000, 900) });
  await expect(rows.nth(1)).toContainText('third.png');
  await expect(rows.nth(1)).not.toContainText('올리지 못함');
  await expect(rows.nth(1).getByRole('textbox')).toHaveValue('글 2');
  await expect(rows.nth(1).getByRole('button', { name: /파일 고르기/ })).toHaveCount(0);
  // 다른 복원 줄은 그대로 비어 있다
  const empty = [poster.rows.nth(0), ...[0, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => rows.nth(i))];
  for (const row of empty) await expect(row).toContainText('고른 파일 없음');

  // 포스터 줄도 제 [파일 고르기]로 그 줄만 채운다(상세의 첫 줄과 버튼 이름이 같다)
  await refill(poster.rows.nth(0), '1번째 이미지 파일 고르기', { name: 'poster.png', mimeType: 'image/png', buffer: png(900, 1300) });
  await expect(poster.rows.nth(0)).toContainText('poster.png');
  await expect(poster.rows.nth(0)).not.toContainText('올리지 못함');
  await expect(poster.rows.nth(0).getByRole('textbox')).toHaveValue('글 0');
  await expect(rows.nth(0)).toContainText('고른 파일 없음');
  await expect(rows.nth(0).getByRole('textbox')).toHaveValue('글 1');
});
