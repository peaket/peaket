import type { PartnerBoxOffice } from '@peaket/api-client/model';

const count = (n: number): string => n.toLocaleString('ko-KR');

/** 합계는 1분 늦고 매표소 값은 지금 것이라 잠깐 어긋날 수 있다. 그때 온라인 몫이 음수로 보이지 않게 한다 */
export function shareText({ soldCount, soldAmount, canceledCount }: Pick<PartnerBoxOffice, 'soldCount' | 'soldAmount' | 'canceledCount'>, soldSeats: number | undefined): string | null {
  if (soldCount + canceledCount === 0) return null;
  const boxOffice = `매표소 ${count(soldCount)}석(${count(soldAmount)}원${canceledCount > 0 ? `, 취소 ${count(canceledCount)}석` : ''})`;
  return soldSeats === undefined ? `${boxOffice}이 위 숫자에 들어 있습니다.` : `팔린 좌석 가운데 온라인 ${count(Math.max(0, soldSeats - soldCount))}석, ${boxOffice}입니다.`;
}
