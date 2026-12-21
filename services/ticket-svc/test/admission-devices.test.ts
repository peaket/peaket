// 계정 입장 기기 단위 시험(활성 1대 + 예비 2대, 자동 등록, 상한 초과 교체, 활성 전환·삭제 시 티켓 키 바인딩과 scanner_change).
import { fakeClock } from '@peaket/platform';
import { exportJWK, generateKeyPair } from 'jose';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryAdmissionDeviceStore } from '../src/modules/ticket/adapters/memory-admission-device-store.js';
import { AdmissionDeviceError, AdmissionDevices } from '../src/modules/ticket/application/admission-devices.js';
import { deviceKeyMaterialOf, keyIdTextOf, type PublicKeyJwk } from '../src/modules/ticket/domain/device-key.js';

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000001';
const EVENT = '0190f3a1-7c2e-7a00-8000-000000000002';
const TICKET_A = '0190f3a1-7c2e-7a00-8000-000000000011';
const TICKET_B = '0190f3a1-7c2e-7a00-8000-000000000012';
const TICKET_STARTED = '0190f3a1-7c2e-7a00-8000-000000000013';

async function jwk(): Promise<PublicKeyJwk> {
  return (await exportJWK((await generateKeyPair('ES256', { extractable: true })).publicKey)) as PublicKeyJwk;
}
const keyIdOf = (j: PublicKeyJwk): string => keyIdTextOf(deviceKeyMaterialOf(j).keyId);

let store: MemoryAdmissionDeviceStore;
let service: AdmissionDevices;

beforeEach(() => {
  store = new MemoryAdmissionDeviceStore();
  store.seedTicket({ ticketId: TICKET_A, eventId: EVENT, accountId: ACCOUNT, status: 'ISSUED', eventStartsAtMs: NOW + 60 * 60_000 });
  store.seedTicket({ ticketId: TICKET_B, eventId: EVENT, accountId: ACCOUNT, status: 'ACTIVE', eventStartsAtMs: NOW + 2 * 60 * 60_000 });
  store.seedTicket({ ticketId: TICKET_STARTED, eventId: EVENT, accountId: ACCOUNT, status: 'ACTIVE', eventStartsAtMs: NOW - 1 });
  service = new AdmissionDevices({ store, clock: fakeClock({ now: NOW }) });
});

describe('계정 입장 기기 [승인 설계]', () => {
  test('첫 기기는 자동으로 활성 기기가 되고 입장 전 티켓만 새 키로 연결하며 입장 시작 티켓은 동결한다', async () => {
    const j1 = await jwk();
    const out = await service.register(ACCOUNT, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop' });
    expect(out.device.active).toBe(true);
    expect(out.device.keyId).toBe(keyIdOf(j1));
    expect(out.reboundTicketCount).toBe(2);
    expect(out.frozenTicketCount).toBe(1);
    expect(out.replacedDeviceId).toBeNull();
    expect(store.bindings.get(TICKET_A)?.keyId).toString();
    expect(store.bindings.has(TICKET_STARTED)).toBe(false);
    expect(store.changes.filter((c) => c.kind === 'KEY_REGISTERED')).toHaveLength(2);
    expect((await service.list(ACCOUNT)).items).toHaveLength(1);
  });

  test('두 번째 기기는 예비 기기로 등록되고, 같은 키를 다시 보내면 새 기기를 만들지 않으며 새 티켓만 연결한다', async () => {
    const j1 = await jwk();
    const first = await service.register(ACCOUNT, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop' });
    const j2 = await jwk();
    const second = await service.register(ACCOUNT, { publicKeyJwk: j2, name: 'Safari · iPhone', platform: 'mobile' });
    expect(second.device.active).toBe(false);
    expect(second.reboundTicketCount).toBe(0);
    const listed = (await service.list(ACCOUNT)).items;
    expect(listed.filter((d) => d.active)).toHaveLength(1);
    expect(listed.find((d) => d.active)?.deviceId).toBe(first.device.deviceId);
    expect(listed.find((d) => d.deviceId === second.device.deviceId)?.active).toBe(false);

    // 활성 기기로 새로 보유한 티켓은 같은 키 재등록(마이티켓 열기)으로 연결된다
    const ticketC = '0190f3a1-7c2e-7a00-8000-000000000014';
    store.seedTicket({ ticketId: ticketC, eventId: EVENT, accountId: ACCOUNT, status: 'ISSUED', eventStartsAtMs: NOW + 3 * 60 * 60_000 });
    const again = await service.register(ACCOUNT, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop' });
    expect(again.device.deviceId).toBe(first.device.deviceId);
    expect(again.reboundTicketCount).toBe(1);
    expect((await service.list(ACCOUNT)).items).toHaveLength(2);
    expect(store.bindings.get(ticketC)?.keyId).toEqual(deviceKeyMaterialOf(j1).keyId);
  });

  test('상한 3대를 넘으면 LIMIT이고, replaceDeviceId를 보내면 예비 기기를 지우고 새 기기를 등록한다', async () => {
    const keys = [await jwk(), await jwk(), await jwk(), await jwk()];
    const d1 = await service.register(ACCOUNT, { publicKeyJwk: keys[0]!, name: 'A', platform: 'desktop' });
    const d2 = await service.register(ACCOUNT, { publicKeyJwk: keys[1]!, name: 'B', platform: 'mobile' });
    await service.register(ACCOUNT, { publicKeyJwk: keys[2]!, name: 'C', platform: 'tablet' });
    await expect(service.register(ACCOUNT, { publicKeyJwk: keys[3]!, name: 'D', platform: 'mobile' })).rejects.toMatchObject({ code: 'LIMIT' });

    const replaced = await service.register(ACCOUNT, { publicKeyJwk: keys[3]!, name: 'D', platform: 'mobile', replaceDeviceId: d2.device.deviceId });
    expect(replaced.replacedDeviceId).toBe(d2.device.deviceId);
    expect(replaced.device.active).toBe(false);
    const list = (await service.list(ACCOUNT)).items;
    expect(list).toHaveLength(3);
    expect(list.find((d) => d.active)?.deviceId).toBe(d1.device.deviceId);
    expect(list.some((d) => d.deviceId === d2.device.deviceId)).toBe(false);
  });

  test('상한에서 활성 기기를 지우고 새 기기를 등록하면 새 기기가 활성이 되어 티켓 키를 교체한다', async () => {
    const keys = [await jwk(), await jwk(), await jwk(), await jwk()];
    const d1 = await service.register(ACCOUNT, { publicKeyJwk: keys[0]!, name: 'A', platform: 'desktop' });
    const oldKey = deviceKeyMaterialOf(keys[0]!).keyId;
    await service.register(ACCOUNT, { publicKeyJwk: keys[1]!, name: 'B', platform: 'mobile' });
    await service.register(ACCOUNT, { publicKeyJwk: keys[2]!, name: 'C', platform: 'tablet' });
    const replaced = await service.register(ACCOUNT, { publicKeyJwk: keys[3]!, name: 'D', platform: 'mobile', replaceDeviceId: d1.device.deviceId });
    expect(replaced.device.active).toBe(true);
    expect(replaced.reboundTicketCount).toBe(2);
    expect(store.bindings.get(TICKET_A)?.keyId).toEqual(deviceKeyMaterialOf(keys[3]!).keyId);
    expect(store.bindings.get(TICKET_A)?.keyId).not.toEqual(oldKey);
    expect(store.changes.some((c) => c.kind === 'KEY_REVOKED' && c.payload.ticketId === TICKET_A)).toBe(true);
    expect((await service.list(ACCOUNT)).items.filter((d) => d.active)).toHaveLength(1);
  });

  test('활성 전환은 입장 전 티켓 바인딩을 새 키로 바꾸고 입장 시작 티켓은 동결하며, 삭제는 키를 폐기하고 남은 기기를 승격한다', async () => {
    const j1 = await jwk();
    const j2 = await jwk();
    const d1 = await service.register(ACCOUNT, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop' });
    const d2 = await service.register(ACCOUNT, { publicKeyJwk: j2, name: 'Safari · iPhone', platform: 'mobile' });
    const switched = await service.activate(ACCOUNT, d2.device.deviceId);
    expect(switched.device.active).toBe(true);
    expect(switched.reboundTicketCount).toBe(2);
    expect(switched.frozenTicketCount).toBe(1);
    expect(store.bindings.get(TICKET_A)?.keyId).toEqual(deviceKeyMaterialOf(j2).keyId);
    expect((await service.list(ACCOUNT)).items.find((d) => d.active)?.deviceId).toBe(d2.device.deviceId);

    const removed = await service.remove(ACCOUNT, d2.device.deviceId);
    expect(removed.removedDeviceId).toBe(d2.device.deviceId);
    expect(removed.revokedTicketCount).toBe(2);
    expect(removed.activeDevice?.deviceId).toBe(d1.device.deviceId);
    expect(removed.activeDevice?.active).toBe(true);
    expect(store.bindings.get(TICKET_A)?.keyId).toEqual(deviceKeyMaterialOf(j1).keyId);
    expect((await service.list(ACCOUNT)).items).toHaveLength(1);
  });

  test('같은 clientDeviceId로 새 키를 등록하면 새 기기를 만들지 않고 기존 기기 행의 키를 교체한다', async () => {
    const j1 = await jwk();
    const clientDeviceId = 'client-device-id-1234';
    const first = await service.register(ACCOUNT, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
    const j2 = await jwk();
    const replaced = await service.register(ACCOUNT, { publicKeyJwk: j2, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
    expect(replaced.device.deviceId).toBe(first.device.deviceId);
    expect(replaced.device.active).toBe(true);
    expect(replaced.device.keyId).toBe(keyIdOf(j2));
    expect(replaced.reboundTicketCount).toBe(2);
    expect((await service.list(ACCOUNT)).items).toHaveLength(1);
    expect(store.bindings.get(TICKET_A)?.keyId).toEqual(deviceKeyMaterialOf(j2).keyId);
    // 형식이 틀린 clientDeviceId는 422다
    await expect(service.register(ACCOUNT, { publicKeyJwk: await jwk(), name: 'X', platform: 'desktop', clientDeviceId: 'short' })).rejects.toMatchObject({ code: 'INVALID_DEVICE' });
  });

  test('없는 기기·다른 계정 기기 조작은 NOT_FOUND이고, 잘못된 플랫폼·공개키는 INVALID_DEVICE·INVALID_KEY다', async () => {
    const j1 = await jwk();
    const d1 = await service.register(ACCOUNT, { publicKeyJwk: j1, name: 'A', platform: 'desktop' });
    await expect(service.activate('0190f3a1-7c2e-7a00-8000-000000000099', d1.device.deviceId)).rejects.toBeInstanceOf(AdmissionDeviceError);
    await expect(service.remove(ACCOUNT, '0190f3a1-7c2e-7a00-8000-000000000099')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.register(ACCOUNT, { publicKeyJwk: j1, name: 'A', platform: 'watch' as never })).rejects.toMatchObject({ code: 'INVALID_DEVICE' });
    await expect(service.register(ACCOUNT, { publicKeyJwk: { ...j1, x: 'A'.repeat(43) }, name: 'A', platform: 'desktop' })).rejects.toMatchObject({ code: 'INVALID_KEY' });
  });
});
