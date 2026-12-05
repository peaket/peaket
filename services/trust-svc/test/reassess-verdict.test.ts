// trust-svc REASSESS 판정 기록(F-04-21-consume, 계획 §3.2·§6.1).
// AvroTelemetryRecorder.reassess가 source REASSESS·pid·eventKey만 싣고 journeyId·deviceRef·queueEntryId를 싣지 않는지,
// 계약(TrustVerdict)의 필수 칸과 금지 칸을 실제 Avro 인코딩·계약 판 디코딩으로 본다.
import { TrustVerdict } from '@peaket/contracts/asyncapi';
import { describe, expect, test } from 'vitest';
import { AvroTelemetryRecorder } from '../src/modules/scoring/adapters/avro-telemetry-recorder.js';
import { asyncapiTelemetry, telemetryEncoder } from './avro-telemetry.js';
import { AT_MS, EVENT, KEY, load, member, need, PID, type ReassessVerdict } from './reassess-support.js';

interface Offered {
  record: string;
  topic: string;
  key: string | null;
  value: Record<string, unknown>;
}

function recorder() {
  const offered: Offered[] = [];
  return {
    offered,
    rec: new AvroTelemetryRecorder(
      { offer: (record, topic, m) => offered.push({ record, topic, key: m.key, value: asyncapiTelemetry(record, m.value) }) },
      telemetryEncoder(),
    ),
  };
}

const verdict = (o: Partial<ReassessVerdict> = {}): ReassessVerdict => ({
  eventId: EVENT,
  pid: PID,
  category: 'CHALLENGED',
  action: 'NONE',
  shadow: true,
  occurredAtMs: AT_MS,
  eventKey: KEY(3001),
  ...o,
});

describe('F-04-21-consume 재평가 판정 기록', () => {
  test('F-04-21-consume TrustVerdict는 source REASSESS·pid·eventKey만 싣고 journeyId·deviceRef를 싣지 않는다', async () => {
    // 새 메서드가 없으면 TypeError가 아니라 단언 실패가 되게 한다
    const mod = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/avro-telemetry-recorder.js'), 'avro-telemetry-recorder 모듈');
    expect(typeof member<unknown>(mod, 'AvroTelemetryRecorder', 'avro-telemetry-recorder.ts')).toBe('function');
    const { offered, rec } = recorder();
    // type-escape: 메서드는 프로토타입에 있어 공개 심볼 검사에 인스턴스를 Record로 넘긴다(F-04-21-consume)
    const reassess = member<(v: ReassessVerdict) => void>(rec as unknown as Record<string, unknown>, 'reassess', 'AvroTelemetryRecorder.reassess');

    reassess(verdict());
    reassess(verdict({ action: 'CHALLENGE', shadow: false, eventKey: KEY(3002) }));

    expect(offered.map((o) => [o.record, o.topic, o.key])).toEqual([
      ['TrustVerdict', 'telemetry.trust-verdicts', null],
      ['TrustVerdict', 'telemetry.trust-verdicts', null],
    ]);
    expect(offered[0]!.value).toMatchObject({
      eventId: EVENT,
      pid: PID,
      category: 'CHALLENGED',
      action: 'NONE',
      source: 'REASSESS',
      shadow: true,
      occurredAt: new Date(AT_MS).toISOString(),
      eventKey: KEY(3001),
    });
    expect(offered[1]!.value).toMatchObject({ action: 'CHALLENGE', source: 'REASSESS', shadow: false, eventKey: KEY(3002) });

    for (const o of offered) {
      // REASSESS에는 여정·기기 가명·대기 기록 ID를 싣지 않는다(asyncapi TrustVerdict x-present-when)
      expect(o.value.journeyId).toBeUndefined();
      expect(o.value.deviceRef).toBeUndefined();
      expect(o.value.queueEntryId).toBeUndefined();
      expect(o.value.pairedEventKey).toBeUndefined();
      expect(o.value.refMissing).toBe(false);
      expect(TrustVerdict.safeParse(o.value).success, JSON.stringify(o.value)).toBe(true);
    }
  });

  test('F-04-21-consume 판정 기록기에 넘긴 금지 칸은 Avro로 나가지 않는다', async () => {
    const { offered, rec } = recorder();
    // type-escape: 프로토타입 메서드라 공개 심볼 검사에 인스턴스를 Record로 넘긴다(F-04-21-consume)
    const reassess = member<(v: ReassessVerdict) => void>(rec as unknown as Record<string, unknown>, 'reassess', 'AvroTelemetryRecorder.reassess');
    const withBanned = {
      ...verdict(),
      journeyId: '0190f3a1-7c2e-7a00-8000-00000000beef',
      deviceRef: 'k1.device-ref',
      queueEntryId: 'qe-1',
      pairedEventKey: KEY(9999),
      // type-escape: 계약에 없는 칸을 일부러 넘겨 기록기가 버리는지 본다(F-04-21-consume)
    } as unknown as ReassessVerdict;

    reassess(withBanned);

    expect(offered).toHaveLength(1);
    const text = JSON.stringify(offered[0]!.value);
    for (const banned of ['0190f3a1-7c2e-7a00-8000-00000000beef', 'k1.device-ref', 'qe-1', KEY(9999)]) expect(text).not.toContain(banned);
    expect(TrustVerdict.safeParse(offered[0]!.value).success).toBe(true);
  });
});
