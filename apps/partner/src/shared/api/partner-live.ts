// 파트너 화면이 부르는 실제 API(openapi partner 태그). 계약의 operationId만 쓰고, 화면마다 fetch를 만들지 않는다.
// 실행부는 늦게 가져온다(await import) — 첫 화면 JS에 API 실행부를 싣지 않는다(docs/frontend.md §4.1).
// 업무마다 partner/ 아래 한 파일이다. 화면은 이 파일로 가져온다.
export { asBlob, newIdempotencyKey, type DownloadedFile } from './partner/files.ts';
export * from './partner/products.ts';
export * from './partner/webhooks.ts';
export * from './partner/merch-orders.ts';
export * from './partner/settlements.ts';
export * from './partner/attendees.ts';
export * from './partner/sales-reports.ts';
export * from './partner/gate.ts';
export * from './partner/box-office.ts';
export * from './partner/extra-opens.ts';
export * from './partner/reserved-seats.ts';
export * from './partner/cancellations.ts';
export * from './partner/productions.ts';
export * from './partner/seller.ts';
export * from './partner/login.ts';
export * from './partner/invitation.ts';
export * from './partner/account-security.ts';
