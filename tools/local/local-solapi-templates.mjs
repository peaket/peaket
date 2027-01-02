// 알림톡 템플릿 심사 창구의 대역(로컬 전용). 관제의 알림 템플릿 화면에서 등록 → 심사 요청 → 승인 → 사용 시작까지 눌러 볼 수 있게 한다.
// - 실제 대행사처럼 등록하면 PENDING, 심사를 요청하면 INSPECTING이고, 몇 초 뒤 저절로 APPROVED가 된다.
// - 등록한 것은 파일에 남긴다. 다시 켜서 잊으면 관제가 15분 안에 '제공자가 지웠다'며 쓰던 템플릿을 멈춘다.
// - 이 창구를 거치지 않은 번호(시드와 더미 자료)는 승인된 템플릿으로 답한다. 같은 까닭이다.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const PATH = /\/kakao\/v2\/templates\/?(?:([^/]+)(\/inspection)?)?$/;
/** 심사를 요청하고 승인되기까지. 화면에서 '심사 중'을 볼 만큼 둔다 */
export const REVIEW_MS = 10_000;

/**
 * 요청 하나를 답으로 바꾸는 함수를 만든다. 템플릿 경로가 아니면 undefined를 준다
 * @param {{ file: string, now?: () => number }} o
 */
export function templateDesk({ file, now = Date.now }) {
  const templates = new Map(Object.entries(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}));
  const save = (row) => {
    templates.set(row.templateId, row);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(Object.fromEntries(templates), null, 2));
    return row;
  };
  const shown = ({ inspectedAt, ...row }) => ({ ...row, status: row.status === 'INSPECTING' && now() >= inspectedAt + REVIEW_MS ? 'APPROVED' : row.status });
  const known = (id) => templates.get(id) ?? { templateId: id, name: id, channelId: null, content: '', categoryCode: null, status: 'APPROVED', comments: [], buttons: [], dateCreated: new Date(0).toISOString() };
  const ok = (body) => ({ status: 200, body });

  return ({ method, url, body }) => {
    const [matched, rawId, inspection] = PATH.exec(url.pathname) ?? [];
    if (matched === undefined) return undefined;
    const id = rawId && decodeURIComponent(rawId);
    if (method === 'POST' && !id) {
      const input = JSON.parse(String(body));
      return ok(shown(save({ ...input, templateId: `KA01TPSIM${randomBytes(8).toString('hex')}`, status: 'PENDING', comments: [], dateCreated: new Date(now()).toISOString() })));
    }
    if (method === 'PUT' && inspection) return ok(shown(save({ ...known(id), status: 'INSPECTING', inspectedAt: now() })));
    if (method === 'GET' && id) return ok(shown(known(id)));
    if (method === 'GET') return ok({ templateList: [...templates.values()].filter((t) => t.name === url.searchParams.get('name')).map(shown) });
    return { status: 404, body: { errorCode: 'NotFound', errorMessage: '없는 경로입니다' } };
  };
}
