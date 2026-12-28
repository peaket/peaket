// 판매자에게 주는 이름·연락처·주소(택배 배송지 ADR-0062, 현장 수령 반품의 수거지 ADR-0630). 제공 동의를 확인하고 주문의 배송지 칸 값으로 바꾼다.
import { consentRequired, consentVersionOutdated, contactRequired, contactUnavailable, dependencyUnavailable } from '../domain/merch-order.js';
import type { AccountPhonesPort, DeliveryColumns } from '../domain/merch-ports.js';
import type { ShopLogger } from './shop-signals.js';

/** recipientPhone은 쓰지 않는다(옛 화면 호환, 계정 번호로 채운다, ADR-0503) */
export type DeliveryInput = { recipientName: string; recipientPhone?: string | undefined; postalCode: string; address: string; addressDetail?: string | undefined };
export type ProvisionConsent = { provisionToSeller?: boolean | undefined; consentVersion?: string | undefined };

export interface DeliveryDetailsDeps {
  /**
   * 계정에 등록한 휴대폰 번호(ADR-0503). 있으면 연락처를 본문 대신 이 값으로 채운다(없음 422 contact-required, 답 없음 503 contact-unavailable).
   * 없는 조립(메모리 시험)은 본문 번호를 쓰고, 본문에도 없으면 422 contact-required다
   */
  accountPhones?: AccountPhonesPort;
  /** 동의 문안의 판(PEAKET_MERCH_CONSENT_VERSION). 없으면 503 */
  consentVersion: string | undefined;
  logger: ShopLogger;
}

export class DeliveryDetails {
  constructor(private readonly d: DeliveryDetailsDeps) {}

  /** @throws ShopProblem 422 consent-required·consent-version-outdated·contact-required · 503 dependency-unavailable·contact-unavailable */
  async resolve(accountId: string, input: DeliveryInput, consent: ProvisionConsent | undefined): Promise<DeliveryColumns> {
    if (!consent || consent.provisionToSeller !== true || !consent.consentVersion) throw consentRequired();
    if (this.d.consentVersion === undefined) {
      this.d.logger.error({ kind: 'merch-consent-version-unset', severity: 'SEV2' }, 'PEAKET_MERCH_CONSENT_VERSION이 없어 배송 정보를 받지 못했다');
      throw dependencyUnavailable();
    }
    if (consent.consentVersion !== this.d.consentVersion) throw consentVersionOutdated();
    return {
      consentVersion: consent.consentVersion,
      recipientName: input.recipientName,
      recipientPhone: await this.#phone(accountId, input.recipientPhone),
      deliveryAddress: [input.postalCode, input.address, input.addressDetail].filter((x) => x !== undefined && x !== '').join(' '),
    };
  }

  /** 번호는 로그에 남기지 않는다 */
  async #phone(accountId: string, bodyPhone: string | undefined): Promise<string> {
    if (!this.d.accountPhones) {
      if (bodyPhone === undefined || bodyPhone === '') throw contactRequired();
      return bodyPhone;
    }
    const r = await this.d.accountPhones.phoneOf(accountId);
    if (r.status === 'UNAVAILABLE') {
      this.d.logger.warn({ kind: 'merch-contact-unavailable' }, '계정 연락처를 확인하지 못해 배송 정보를 받지 못했다');
      throw contactUnavailable();
    }
    if (r.status !== 'OK') throw contactRequired();
    // 주문 행은 숫자만 둔다(계약 MerchDelivery.recipientPhone 꼴과 같다)
    const digits = r.phone.replace(/[^0-9]/g, '');
    if (!/^[0-9]{8,12}$/.test(digits)) throw contactRequired();
    return digits;
  }
}
