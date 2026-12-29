// SCR-065 파트너사 등록의 초안·검사·본문(openapi OpsPromoterCreate, ADR-0656). 사업자 정보와 첫 계약 조건을 한 번에 받는다.
import type { OpsPromoterCreate } from '@peaket/api-client/model';
import { formatBusinessRegNo, isBusinessRegNo } from './business-info';
import { contractProblemMessage, parseBp, type GuaranteeKind } from './contracts';

export interface PromoterRegistrationDraft {
  legalName: string;
  businessRegNo: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  mailOrderReportNo: string;
  isVerified: boolean;
  rate: string;
  guarantee: string;
  kind: GuaranteeKind;
}

export const EMPTY_REGISTRATION: PromoterRegistrationDraft = {
  legalName: '',
  businessRegNo: '',
  representative: '',
  address: '',
  phone: '',
  email: '',
  mailOrderReportNo: '',
  isVerified: false,
  rate: '10',
  guarantee: '10',
  kind: 'DEPOSIT',
};

/** 틀릴 수 있는 칸. 화면에 놓인 차례이고, 이 차례로 첫 오류 칸에 초점을 옮긴다 */
export const REGISTRATION_FIELDS = ['legalName', 'businessRegNo', 'representative', 'address', 'phone', 'email', 'rate', 'guarantee'] as const;
export type RegistrationField = (typeof REGISTRATION_FIELDS)[number];
export type RegistrationErrors = Partial<Record<RegistrationField, string>>;

/** 칸을 고친다. 고친 칸의 오류만 지운다. 번호는 000-00-00000 꼴로 맞춘다 */
export function editRegistration(
  { draft, errors }: { draft: PromoterRegistrationDraft; errors: RegistrationErrors },
  change: Partial<PromoterRegistrationDraft>,
): { draft: PromoterRegistrationDraft; errors: RegistrationErrors } {
  const next = { ...draft, ...change };
  const kept: RegistrationErrors = Object.fromEntries(Object.entries(errors).filter(([field]) => !(field in change)));
  return { draft: { ...next, businessRegNo: formatBusinessRegNo(next.businessRegNo) }, errors: kept };
}

const isEmail = (value: string): boolean => /^[A-Za-z0-9_'+.-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/.test(value);
const isPhone = (value: string): boolean => /^[0-9+()\-\s]+$/.test(value);

/** 초안을 확인해 보낼 본문으로. 틀리면 칸마다 오류 글을 준다 */
export function registrationOf(draft: PromoterRegistrationDraft): { ok: true; body: OpsPromoterCreate } | { ok: false; errors: RegistrationErrors } {
  const commissionRateBp = parseBp(draft.rate);
  const guaranteeRateBp = parseBp(draft.guarantee);
  const email = draft.email.trim();
  const phone = draft.phone.trim();
  const errors: RegistrationErrors = {
    ...(draft.legalName.trim() ? {} : { legalName: '사업자등록증의 상호를 적어 주세요.' }),
    ...(isBusinessRegNo(draft.businessRegNo) ? {} : { businessRegNo: '사업자등록번호 10자리를 적어 주세요.' }),
    ...(draft.representative.trim() ? {} : { representative: '대표자 이름을 적어 주세요.' }),
    ...(draft.address.trim() ? {} : { address: '사업장 주소를 적어 주세요.' }),
    ...(isPhone(phone) ? {} : { phone: '전화번호를 숫자와 하이픈으로 적어 주세요.' }),
    ...(isEmail(email) ? {} : { email: '이메일을 name@example.com 꼴로 적어 주세요.' }),
    ...(commissionRateBp === undefined ? { rate: '수수료율은 0~100%로 적어 주세요.' } : {}),
    ...(guaranteeRateBp === undefined ? { guarantee: '보증 비율은 0~100%로 적어 주세요.' } : {}),
  };
  if (commissionRateBp === undefined || guaranteeRateBp === undefined || Object.keys(errors).length > 0) return { ok: false, errors };
  const mailOrderReportNo = draft.mailOrderReportNo.trim();
  return {
    ok: true,
    body: {
      legalName: draft.legalName.trim(),
      business: {
        businessRegNo: draft.businessRegNo,
        representative: draft.representative.trim(),
        address: draft.address.trim(),
        phone,
        email,
        ...(mailOrderReportNo ? { mailOrderReportNo } : {}),
        isVerified: draft.isVerified,
      },
      commissionRateBp,
      guaranteeRateBp,
      guaranteeKind: draft.kind,
    },
  };
}

/** 등록 실패 글. 계약 변경의 글과 뜻이 다른 상태만 따로 적는다 */
export function registrationProblemMessage(err: unknown): string {
  const status = (err as { status?: number } | undefined)?.status;
  if (status === 400 || status === 422) return '입력한 값을 서버가 받지 않았습니다. 사업자 정보와 계약 조건을 확인해 주세요.';
  if (status === 403) return '이 역할은 파트너사를 등록할 수 없습니다.';
  if (status === 503) return '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  return contractProblemMessage(err);
}
