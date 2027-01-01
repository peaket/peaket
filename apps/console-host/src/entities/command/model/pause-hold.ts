// 입장 일시정지(명령 2)를 끝날 시각에 열지 않고 멈춘 채 둔 까닭을 사람 말로 바꾼다(ADR-0721).
import type { CommandReleaseHold } from '@peaket/api-client/model';

type Problem = CommandReleaseHold['problems'][number];

const REASONS: Record<Problem['key'], Record<Problem['status'], string>> = {
  SERVERS: { BAD: '대기·구매·결제 서버 가운데 응답하지 않는 것이 있습니다', UNKNOWN: '대기·구매·결제 서버의 상태를 읽지 못했습니다' },
  DATASTORES: { BAD: '저장소가 정상이 아닙니다', UNKNOWN: '저장소의 상태를 읽지 못했습니다' },
  PAYMENT_PROVIDER: { BAD: '결제사 호출이 막혔거나 한도를 넘었습니다', UNKNOWN: '결제사의 상태를 읽지 못했습니다' },
  ERROR_RATE: { BAD: '입장부터 결제까지 실패가 기준보다 많습니다', UNKNOWN: '입장부터 결제까지의 실패 비율을 읽지 못했습니다' },
  INCIDENTS: { BAD: '가장 심각한 경보(SEV1)가 걸려 있습니다', UNKNOWN: '걸린 경보를 읽지 못했습니다' },
  READINESS: { BAD: '오픈 전 점검에서 필수 항목이 아직 통과하지 못했습니다', UNKNOWN: '오픈 전 점검의 필수 항목을 읽지 못했습니다' },
  SENDING: { BAD: '다시 들이라는 명령이 입장 제어에 닿지 않았습니다', UNKNOWN: '다시 들이라는 명령이 입장 제어에 닿지 않았습니다' },
};

/** 화면보다 새 서버가 모르는 까닭을 보내도 줄을 빠뜨리지 않는다 */
export const pauseHoldReasons = (problems: readonly Problem[]): string[] => problems.map(({ key, status }) => REASONS[key]?.[status] ?? '정상인지 확인하지 못했습니다');
