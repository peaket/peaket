// 스캐너와 스태프 휴대폰 흐름이 함께 쓰는 것. 카메라는 화면 안의 그림판으로 바꿔, 다른 사람의 화면에 뜬 QR을 그대로 비춘다.
import { readFileSync } from 'node:fs';
import { createStaffAccount } from '../../flows/lib/fan.mjs';
import { placeDevice } from '../../flows/lib/scanner.mjs';
import { URLS } from '../../flows/lib/stage.mjs';
import { waitFor } from '../../flows/lib/wait.mjs';
import { browserCookies } from './actors.mjs';
import { PHONE, providerCookie } from './fan-web.mjs';
import { SCREEN } from './recorder.mjs';

const SLOW_PAGE_MS = 40_000;
const STAFF_HOST = 'staff.localhost';

/** 카메라 대신 그림판의 영상을 준다. window.__camera(그림 주소)로 비출 것을 바꾸고, 없으면 빈 바닥을 비춘다 */
function paperCamera() {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: 1280, height: 720 });
  const pen = canvas.getContext('2d');
  let shown = null;
  window.__camera = async (url) => {
    if (!url) { shown = null; return; }
    const image = new Image();
    image.src = url;
    await image.decode();
    shown = image;
  };
  setInterval(() => {
    pen.fillStyle = '#8d8f94';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    if (!shown) return;
    const side = 460;
    const scale = side / Math.max(shown.width, shown.height);
    const [w, h] = [shown.width * scale, shown.height * scale];
    pen.fillStyle = '#fff';
    pen.fillRect((1280 - w) / 2 - 30, (720 - h) / 2 - 30, w + 60, h + 60);
    pen.drawImage(shown, (1280 - w) / 2, (720 - h) / 2, w, h);
  }, 80);
  const media = navigator.mediaDevices ?? {};
  media.getUserMedia = async () => {
    if (sessionStorage.getItem('walkthrough-no-camera')) throw new DOMException('거부', 'NotAllowedError');
    return canvas.captureStream(12);
  };
  if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: media });
}

/** 스캐너 기기 하나. 등록 전의 빈 기기다 */
export async function scannerActor({ recorder }, name) {
  const actor = await recorder.actor(name, { size: SCREEN.tablet, context: { permissions: ['camera'], hasTouch: true } });
  await actor.context.addInitScript(paperCamera);
  actor.page.setDefaultTimeout(SLOW_PAGE_MS);
  return Object.assign(actor, { origin: URLS.scannerWeb });
}

/** 화면에 보이는 QR을 찍어 스캐너 카메라 앞에 댄다 */
export async function holdUp(scanner, locator) {
  const image = await locator.screenshot();
  await scanner.page.evaluate((url) => window.__camera(url), `data:image/png;base64,${image.toString('base64')}`);
}
/** 카메라 권한을 거두거나 돌려준다. 다음에 카메라를 켤 때부터다 */
export const setCamera = (scanner, isAllowed) => scanner.page.evaluate((on) => (on ? sessionStorage.removeItem('walkthrough-no-camera') : sessionStorage.setItem('walkthrough-no-camera', '1')), isAllowed);
export const takeAway = (scanner) => scanner.page.evaluate(() => window.__camera(null));

/** 현장 스태프의 휴대폰. 본인확인을 마친 스태프 계정으로 로그인돼 있다 */
export async function staffPhone({ recorder, stage }, name, { staff } = {}) {
  const person = staff ?? (await createStaffAccount(stage, 'staff'));
  const cookies = ['localhost', STAFF_HOST].flatMap((host) => browserCookies(person.client, host));
  const actor = await recorder.actor(name, { ...PHONE, cookies });
  await actor.context.addCookies([providerCookie(person.person)]);
  actor.page.setDefaultTimeout(SLOW_PAGE_MS);
  return Object.assign(actor, { staff: person, origin: URLS.staffWeb });
}

/** 파트너가 보낸 초대 메일의 링크. 로컬 서버는 메일을 파일에 남긴다 */
export async function inviteStaff(stage, partner, eventId, staff, role) {
  await partner.client.call('스태프 초대', `POST /v1/partner/events/${eventId}/staff-invitations`, { body: { invitations: [{ email: staff.person.email, role }] } });
  const file = `${stage.env('identity').PEAKET_STAFF_MAIL_DIR}/staff-invite-mail.jsonl`;
  const read = async () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).findLast((m) => m.to === staff.person.email && m.eventId === eventId)?.link;
  return waitFor('스태프 초대 메일', read, { timeoutMs: 30_000 });
}

/** 관제가 기기 이름만 등록하고 받은 등록 코드. 코드는 스캐너 화면에 사람이 넣는다 */
export async function newEnrollment(ops, promoterId, name) {
  const { body } = await ops.client.call('스캐너 기기 등록', 'POST /v1/ops/scanner-devices', { body: { name, promoterId } });
  return { deviceId: body.deviceId, code: body.enrollmentCode, name };
}
export { placeDevice };

/** 스캐너에 뜬 QR의 주소. 휴대폰으로 찍은 것과 같다 */
export function approvalLinkOf(scanner) {
  if (scanner.approvalLink === undefined) throw new Error('스캐너가 아직 확인 코드를 받지 못했습니다');
  return scanner.approvalLink;
}
/** 스캐너가 받은 승인 주소를 기억해 둔다. 화면의 QR에 든 주소와 같다 */
export function rememberApproval(scanner) {
  scanner.page.on('response', async (r) => {
    if (r.url().endsWith('/v1/scanner/device-authorizations') && r.ok()) scanner.approvalLink = (await r.json()).verificationUriComplete;
  });
}
