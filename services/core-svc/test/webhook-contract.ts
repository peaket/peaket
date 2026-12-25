// openapi PartnerWebhookEvent(8종)의 필수·허용 칸을 읽어 만든 본문과 견준다. 시험이 계약을 손으로 옮겨 적지 않게 한다.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

interface Shape {
  title: string;
  required: string[];
  properties: Record<string, unknown>;
  then?: { required: string[] };
  else?: { required: string[] };
}
const doc = parse(readFileSync(new URL('../../../docs/api/openapi.yaml', import.meta.url), 'utf8')) as {
  components: { schemas: { PartnerWebhookEvent: { properties: { data: { oneOf: Shape[] } } } } };
};
const SHAPES = new Map(doc.components.schemas.PartnerWebhookEvent.properties.data.oneOf.map((s) => [s.title, s]));

export const webhookContract = {
  /** 빠진 필수 칸과 계약에 없는 칸의 이름 */
  problems(payload: unknown): string[] {
    const p = payload as { type: string; timestamp: string; data: Record<string, unknown> };
    const s = SHAPES.get(p.type);
    if (!s) return [`모르는 종류 ${p.type}`];
    const more = (p.data['kind'] === 'EVENT' ? s.then : s.else)?.required ?? [];
    return [...[...s.required, ...more].filter((k) => p.data[k] === undefined).map((k) => `없음 ${k}`), ...Object.keys(p.data).filter((k) => !(k in s.properties)).map((k) => `모름 ${k}`)];
  },
};
