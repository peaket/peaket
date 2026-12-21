// 계정 입장 기기 저장소 포트(Drizzle은 운영, Memory는 단위 시험).
// 등록·활성 전환·삭제는 같은 트랜잭션에서 계정 기기 상태와 티켓별 device_key 바인딩, scanner_change를 함께 바꾼다.
import type {
  AdmissionDevice,
  AdmissionDeviceActivationInput,
  AdmissionDeviceActivationResult,
  AdmissionDeviceRegistrationInput,
  AdmissionDeviceRegistrationResult,
  AdmissionDeviceRemovalInput,
  AdmissionDeviceRemovalResult,
} from './admission-device.js';

export interface AdmissionDeviceStore {
  list(accountId: string): Promise<readonly AdmissionDevice[]>;
  register(input: AdmissionDeviceRegistrationInput): Promise<AdmissionDeviceRegistrationResult>;
  activate(input: AdmissionDeviceActivationInput): Promise<AdmissionDeviceActivationResult>;
  remove(input: AdmissionDeviceRemovalInput): Promise<AdmissionDeviceRemovalResult>;
}
