/**
 * 화면 HTML 요청에만 세션 쿠키를 싣는다. __Host-·__Secure- 쿠키는 http 주소에서 엔진마다 다르게 다뤄 쿠키 저장소에 넣지 않는다.
 * 서버가 다른 화면으로 넘기면 그대로 넘겨받는다(maxRedirects 0).
 */
export async function sendCookieWithDocuments(page, origin, cookie) {
  await page.route((url) => (origin === undefined ? true : url.origin === origin), async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch({ headers: { ...route.request().headers(), cookie }, maxRedirects: 0 });
    await route.fulfill({ response });
  });
}
