// 돈이 실제로 나가는 날의 은행 영업일(settlement §5.1, ADR-0673): 주말·공휴일·노동절(5월 1일, 은행이 쉰다)을 뺀다.
// 날짜는 KST 날짜 키(YYYY-MM-DD)다. 공휴일은 사람이 일하는 기한과 같은 파일에서 읽는다(business-calendar.ts).
import { isKstBusinessDay, kstDateKey } from './business-calendar.js';

const DAY_MS = 24 * 60 * 60 * 1_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
/** 지급 묶음은 지급일 전 은행 영업일의 이 시각(KST)에 만든다 */
const BATCH_HOUR = 9;
/** 달력이 잘못돼도 끝나도록 하는 한도. 은행이 이보다 길게 쉬는 일은 없다 */
const LONGEST_CLOSURE_DAYS = 60;

export const isBankBusinessDay = (dateKey: string, holidays: ReadonlySet<string>): boolean => isKstBusinessDay(dateKey, holidays) && !dateKey.endsWith('-05-01');

const shift = (dateKey: string, days: number): string => new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function nearestBankBusinessDay(dateKey: string, step: 1 | -1, holidays: ReadonlySet<string>): string {
  let key = dateKey;
  for (let i = 0; i < LONGEST_CLOSURE_DAYS; i += 1) {
    key = shift(key, step);
    if (isBankBusinessDay(key, holidays)) return key;
  }
  throw new RangeError('은행 영업일을 찾을 수 없다(공휴일 파일을 확인한다)');
}

export const nextBankBusinessDay = (dateKey: string, holidays: ReadonlySet<string>): string => nearestBankBusinessDay(dateKey, 1, holidays);
export const previousBankBusinessDay = (dateKey: string, holidays: ReadonlySet<string>): string => nearestBankBusinessDay(dateKey, -1, holidays);

/** 그 시각의 KST 날짜에서 은행 영업일 n일 뒤의 날짜 */
export function bankBusinessDaysAfter(at: Date, n: number, holidays: ReadonlySet<string>): string {
  let key = kstDateKey(at);
  for (let i = 0; i < n; i += 1) key = nextBankBusinessDay(key, holidays);
  return key;
}

/** 지금 확정된 정산서가 들 수 있는 가장 이른 지급일. 오늘 묶음을 이미 만들었으면 다음 묶음의 지급일이다 */
export function earliestPayoutDate(now: Date, holidays: ReadonlySet<string>): string {
  const today = kstDateKey(now);
  const isBeforeBatch = isBankBusinessDay(today, holidays) && new Date(now.getTime() + KST_OFFSET_MS).getUTCHours() < BATCH_HOUR;
  const batchDay = isBeforeBatch ? today : nextBankBusinessDay(today, holidays);
  return nextBankBusinessDay(batchDay, holidays);
}
