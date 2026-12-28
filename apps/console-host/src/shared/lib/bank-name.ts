// 정산 계좌의 은행 코드 → 은행 이름. 코드와 이름의 정본은 packages/validation의 REFUND_BANKS이고, 콘솔은 그 묶음에 기대지 않아 여기에 옮겨 둔다(같은지는 bank-name.test.mjs가 본다)
const BANK_NAMES: Readonly<Record<string, string>> = {
  '02': 'KDB산업은행',
  '03': 'IBK기업은행',
  '06': 'KB국민은행',
  '07': '수협은행',
  '11': 'NH농협은행',
  '12': '지역농협',
  '20': '우리은행',
  '23': 'SC제일은행',
  '27': '한국씨티은행',
  '31': '대구은행',
  '32': '부산은행',
  '34': '광주은행',
  '35': '제주은행',
  '37': '전북은행',
  '39': '경남은행',
  '45': '새마을금고',
  '48': '신협',
  '50': '저축은행',
  '54': 'HSBC은행',
  '64': '산림조합',
  '71': '우체국',
  '81': '하나은행',
  '88': '신한은행',
  '89': '케이뱅크',
  '90': '카카오뱅크',
  '92': '토스뱅크',
};

/** 모르는 코드는 그대로 보이지 않는다. 앞에 0을 붙인 세 자리 코드도 같은 은행으로 읽는다 */
export const bankName = (code: string): string => BANK_NAMES[code.replace(/^0(?=\d{2}$)/, '')] ?? '은행 확인 필요';

/** '우리은행 ****1234' */
export const accountText = (bankCode: string, last4: string | null): string => `${bankName(bankCode)} ****${last4 ?? ''}`;
