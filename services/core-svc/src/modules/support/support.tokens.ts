// support 모듈의 주입 토큰. 받는 층이 모듈 파일을 가져오며 순환하지 않게 따로 둔다.
export const INQUIRY_STORE = Symbol('support.inquiry-store');
export const INQUIRY_ORDERS = Symbol('support.inquiry-orders');
export const PURCHASE_INQUIRY_ORDERS = Symbol('support.purchase-inquiry-orders');
export const MERCH_INQUIRY_ORDERS = Symbol('support.merch-inquiry-orders');
export const INQUIRY_REPLY_NOTIFIER = Symbol('support.inquiry-reply-notifier');
export const INQUIRY_AUTO_CLOSE_SIGNALS = Symbol('support.inquiry-auto-close-signals');
