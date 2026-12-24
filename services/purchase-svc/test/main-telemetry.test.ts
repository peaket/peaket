// 텔레메트리 설정이 없거나 틀려도 purchase-svc는 시작한다(ADR-0249 결정 4, 배포 조건). 시작 파일을 읽어 규칙을 고정한다
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

// 운영 조립은 start.ts에 있다(main.ts는 환경 값과 SIGTERM만 잇는다, BUILD_ORDER PRF-215)
const src = readFileSync(fileURLToPath(new URL('../src/start.ts', import.meta.url)), 'utf8');

test('텔레메트리설정이없으면_경고하고_낼기록은버린수로세며_시작을막지않는다', () => {
  expect(src).toMatch(/service\.logger\.warn\(\{ dep: 'telemetry-kafka' \}, warning\)/);
  expect(src).toMatch(/telemetryOff\(telemetryKafka\.warning\)/);
  // 꺼져 있으면 좌석 행동 요약·홀드 시도 둘 다 내지 않고 버린 수만 센다(F-04-2, ADR-0357 결정 8)
  expect(src).toMatch(/behaviorSignals = \{ record: \(\) => telemetryDropped\('BehaviorSignal', 1\) \}/);
  expect(src).toMatch(/holdAttempts = \{ record: \(\) => telemetryDropped\('HoldAttempt', 1\) \}/);
  expect(src).not.toMatch(/throw[^\n]*telemetryKafka/);
});

test('P-T51 ④ 결제화면행동신호는_텔레메트리클러스터의버퍼로내고_꺼져있으면버린수로센다', () => {
  // telemetry.behavior는 텔레메트리 클러스터 토픽이다(asyncapi servers). 거래·제어 생산자(kafka.brokers)로 보내지 않는다
  expect(src).not.toMatch(/createKafkaProducer\(\{[^}]*brokers: kafka\.brokers/);
  expect(src).toMatch(/startLate\.behavior = new KafkaBehaviorSignals\(\{ send: async \(r\) => r\.messages\.forEach\(\(m\) => offer\('BehaviorSignal', r\.topic, m\)\) \}/);
  expect(src).toMatch(/startLate\.behavior = \{ publish: async \(\) => telemetryDropped\('BehaviorSignal', 1\) \}/);
});

test('실패한뒤다시연결할수있게_생산자공장을넘기고_종료때는지금생산자를시간안에끊는다', () => {
  expect(src).toMatch(/kafkaTelemetrySend\(\(\) => createKafkaProducer\(/);
  expect(src).toMatch(/telemetrySender\?\.disconnect\(TELEMETRY_CLOSE_MS\)/);
});

test('Kafka모듈을싣지못해도_경고하고텔레메트리를끈쪽으로내려간다', () => {
  const i = src.indexOf("await import('@peaket/platform/stream-worker')");
  expect(i).toBeGreaterThan(-1);
  const before = src.slice(Math.max(0, i - 120), i);
  expect(before).toMatch(/try \{/);
  expect(src).toMatch(/catch[^\n]*\{[\s\S]{0,200}telemetryOff\(/);
});

test('서비스닫기가실패해도_텔레메트리를닫는다', () => {
  expect(src).toMatch(/\.then\(\(\) => service\.close\(\)\)\s*\.finally\(closeTelemetry\)/);
});
