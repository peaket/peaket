import { REPORT_STAGES } from '../domain/report.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 저장소 안의 이름. 서버가 만든 값만 쓴다: 회차는 소문자 UUID, 단계는 R0~R3. 그 밖은 저장소를 부르기 전에 던진다(asvs/analytics.md 5.3.2) */
export function reportKeyBase(eventId: string, stage: string): string {
  if (!UUID.test(eventId)) throw new RangeError('리포트 키의 회차 ID가 UUID가 아니다');
  if (!(REPORT_STAGES as readonly string[]).includes(stage)) throw new RangeError('리포트 키의 단계가 R0~R3이 아니다');
  return `reports/${eventId}/${stage}`;
}
