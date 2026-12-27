/** 방금 한 일의 결과. 화면 맨 위 한 자리에 보인다 */
export interface WebhookNotice {
  /** 어느 주소의 일인가. 새 주소를 등록하는 중이면 null이다. 그 주소를 고른 동안에만 보인다 */
  endpointId: string | null;
  kind: 'ok' | 'error';
  text: string;
}

/** 새 일을 시작할 때 null로 지운다 */
export type SetWebhookNotice = (notice: WebhookNotice | null) => void;
