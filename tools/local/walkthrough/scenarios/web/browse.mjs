// 팬 웹: 둘러보기(홈, 검색, 공연 상세, 찜과 알림 신청, 언어, 도움말)
import { expectGone, expectText } from '../../lib/expect.mjs';
import { clickText, press, sharedEvent, MAIN_EVENT, PHONE, web, webFan } from '../../lib/fan-web.mjs';

const UPCOMING = 'e0000088-5eed-4000-8000-000000000136';
const DREAM = 'e0000002-0000-4000-8000-000000000002';

export default [
  {
    id: 'W03-search',
    app: 'web',
    title: '보고 싶은 공연을 홈과 검색에서 찾는다',
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '홈을 열고 배너를 멈춘 뒤 다음 배너로 넘긴다', async (p) => {
        await p.goto(web('/'));
        await press(p, '슬라이드 일시정지');
        await press(p, '다음 슬라이드');
        await press(p, '이전 슬라이드');
        await p.getByRole('button', { name: '슬라이드 재생' }).first().waitFor();
      }, { covers: ['web.home.banner'] });
      await recorder.step(a, '오픈 예정, 테마, 공연장 목록을 옆으로 넘겨 본다', async (p) => {
        for (const name of ['오픈 예정 다음 공연 보기', /겨울에 만나요 다음 공연 보기/]) { const b = p.getByRole('button', { name }).first(); await b.scrollIntoViewIfNeeded(); await b.click(); }
        await p.getByRole('region', { name: '공연장' }).scrollIntoViewIfNeeded();
      }, { covers: ['web.home.rails', 'web.home.now-on-sale'] });
      await recorder.step(a, '전체 장르를 펴서 연극을 고르면 연극만 나온다', async (p) => {
        await p.evaluate(() => scrollTo(0, 0));
        await press(p, '전체 장르');
        await p.getByRole('dialog', { name: '전체 장르' }).getByRole('link', { name: '연극' }).click();
        await p.waitForURL(/genre=theater/);
        await p.getByRole('radio', { name: '연극' }).and(p.locator(':checked')).waitFor({ state: 'attached' });
      }, { covers: ['web.shell.genres', 'web.home.genre-tiles'] });
      await recorder.step(a, '검색창에 "밤"을 넣으면 후보가 뜨고, 고르면 그 공연으로 간다', async (p) => {
        const box = p.getByRole('combobox', { name: /검색/ }).first();
        await box.click();
        await box.pressSequentially('밤', { delay: 120 });
        await p.getByRole('option', { name: /한여름 밤의 꿈/ }).click();
        await p.waitForURL(new RegExp(DREAM));
      }, { covers: ['web.search.autocomplete'] });
      await recorder.step(a, '한글 자판을 켜지 않고 qkadml를 쳐도 "밤의"로 찾아 준다', async (p) => {
        const box = p.getByRole('combobox', { name: /검색/ }).first();
        await box.fill('qkadml');
        await box.press('Enter');
        await expectText(p, /'밤의'로 찾은 결과입니다/);
        await p.getByRole('link', { name: /'qkadml'로 찾기/ }).click();
        await expectText(p, '검색 결과가 없습니다');
      }, { covers: ['web.search.keyboard-convert', 'web.search.empty'] });
      await recorder.step(a, '최근 검색어가 남아 있고 하나씩 지우거나 모두 지울 수 있다', async (p) => {
        const box = p.getByRole('combobox', { name: /검색/ }).first();
        await box.fill('');
        await box.click();
        await expectText(p, '최근 검색어');
        await p.getByRole('button', { name: /최근 검색어 .* 지우기/ }).first().click();
        const all = p.getByRole('button', { name: '최근 검색어 전체 지우기' });
        if (await all.isVisible()) await all.click();
        await p.keyboard.press('Escape');
      }, { covers: ['web.search.recent'] });
      await recorder.step(a, '판매 중인 공연만, 공연장은 피켓 아레나로 좁힌다', async (p) => {
        await p.goto(web('/search'));
        await clickText(p.getByRole('group', { name: '예매 상태' }), '판매 중');
        await p.waitForURL(/status=on_sale/i);
        await p.getByRole('button', { name: /공연장 찾기/ }).click();
        const dialog = p.getByRole('dialog', { name: '공연장 찾기' });
        await dialog.getByRole('searchbox').fill('아레나');
        await dialog.getByRole('option', { name: /피켓 아레나/ }).click();
        await dialog.getByRole('button', { name: /^적용/ }).click();
        await p.getByRole('button', { name: '피켓 아레나 필터 해제' }).waitFor();
      }, { covers: ['web.search.filter-status', 'web.search.filter-venue'] });
      await recorder.step(a, '인기 순으로 바꾸고 날짜를 정한 뒤, 걸어 둔 필터를 하나씩 푼다', async (p) => {
        await p.getByRole('combobox', { name: '정렬' }).click();
        await p.getByRole('option', { name: '인기' }).click();
        await p.waitForURL(/sort=/);
        await clickText(p.getByRole('group', { name: '공연 일정' }), '기간 정하기');
        const day = (add) => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
        await p.getByLabel('시작일').fill(day(1));
        await p.getByLabel('종료일').fill(day(60));
        await p.waitForURL(/(from|dateFrom)=/i);
        await p.getByRole('button', { name: '피켓 아레나 필터 해제' }).click();
        await p.getByRole('button', { name: '피켓 아레나 필터 해제' }).waitFor({ state: 'hidden' });
      }, { covers: ['web.search.sort', 'web.search.filter-date', 'web.search.filter-clear'] });
      await recorder.step(a, '지난 공연까지 켜면 끝난 공연도 나온다', async (p) => {
        await p.goto(web('/search'));
        const count = async () => Number((await p.getByRole('heading', { name: /검색 결과 \d+개/ }).innerText()).match(/\d+/)[0]);
        const before = await count();
        await clickText(p, '지난 공연 제외');
        await p.waitForFunction((n) => Number(document.querySelector('main')?.innerText.match(/검색 결과 (\d+)개/)?.[1]) > n, before);
      }, { covers: ['web.search.include-past'] });
      await recorder.step(a, '목록이 길면 다음 쪽으로 넘긴다', async (p) => {
        await p.getByRole('link', { name: /^다음/ }).click();
        await p.waitForURL(/page=2/);
      }, { covers: ['web.search.paging'] });
    },
  },
  {
    id: 'W04-detail',
    app: 'web',
    title: '공연 상세를 읽고 찜과 알림을 걸어 둔다',
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '공연 상세에서 섹션 탭으로 상세정보, 판매 조건, 장소를 오간다', async (p) => {
        await p.goto(web(`/events/${DREAM}`));
        const tabs = p.getByRole('navigation', { name: '섹션 바로가기' });
        for (const name of ['상세정보', '판매 조건', '장소']) await tabs.getByRole('link', { name }).click();
      }, { covers: ['web.detail.tabs', 'web.detail.conditions'] });
      await recorder.step(a, '다른 날짜의 회차로 바꾸면 그 회차의 일정과 상태가 나온다', async (p) => {
        const before = p.url();
        await p.getByRole('complementary', { name: '회차와 예매' }).locator('a[href*="/events/"]:not([aria-current])').first().click();
        await p.waitForURL((u) => u.href !== before);
        await p.goto(web(`/events/${DREAM}`));
      }, { covers: ['web.detail.rounds'] });
      await recorder.step(a, '상세정보를 펼치고 접는다', async (p) => {
        await p.getByRole('button', { name: '상세정보 더보기' }).click();
        await p.getByRole('button', { name: '상세정보 접기' }).click();
      }, { covers: ['web.detail.more'] });
      await recorder.step(a, '장소 지도를 보고 주소를 복사한다', async (p) => {
        await p.getByRole('region', { name: /위치 지도/ }).scrollIntoViewIfNeeded();
        await press(p, '주소 복사');
        await expectText(p, /복사했습니다/);
      }, { covers: ['web.detail.venue-map', 'web.detail.copy-address'] });
      await recorder.step(a, '취소 기준, 예매 안내사항, 판매자 정보를 창으로 확인한다', async (p) => {
        for (const [name, seen] of [['취소·환불 안내사항', '취소 시점'], ['예매 안내사항', '양도'], ['판매자 정보', '사업자등록번호']]) {
          await p.getByRole('button', { name, exact: true }).click();
          const dialog = p.getByRole('dialog', { name });
          await expectText(dialog, seen);
          if (name === '예매 안내사항') await dialog.getByRole('button', { name: '양도', exact: true }).click();
          await dialog.getByRole('button', { name: '닫기', exact: true }).click();
        }
      }, { covers: ['web.detail.cancel-policy', 'web.detail.booking-guide', 'web.detail.seller'] });
      await recorder.step(a, '친구에게 보내려고 링크를 복사한다', async (p) => {
        await p.evaluate(() => scrollTo(0, 0));
        await p.getByRole('button', { name: '공유하기' }).first().click();
        await p.getByRole('dialog', { name: '공유하기' }).getByRole('button', { name: '링크 복사하기' }).click();
        await expectText(p, /복사했습니다/);
      }, { covers: ['web.detail.share'] });
      await recorder.step(a, '찜하고, 아직 열리지 않은 공연에는 오픈 알림을 신청한다', async (p) => {
        await p.keyboard.press('Escape');
        await p.getByRole('button', { name: '찜하기' }).first().click();
        await p.goto(web(`/events/${UPCOMING}`));
        await p.getByRole('button', { name: '찜하기' }).first().click();
        await p.getByRole('button', { name: /오픈 알림 받기/ }).first().click();
        await p.getByRole('button', { name: /오픈 알림/ }).and(p.locator('[aria-pressed=true]')).first().waitFor();
      }, { covers: ['web.detail.like', 'web.alert.open'] });
      await recorder.step(a, '찜 화면에서 찜한 공연 둘을 보고 하나를 풀었다가 다시 찜한다', async (p) => {
        await p.goto(web('/my/likes'));
        await p.getByRole('button', { name: /한여름 밤의 꿈 찜 해제/ }).click();
        await p.getByRole('button', { name: /한여름 밤의 꿈 다시 찜하기/ }).click();
        await p.getByRole('button', { name: /한여름 밤의 꿈 찜 해제/ }).waitFor();
      }, { covers: ['web.likes.list', 'web.likes.toggle'] });
      await recorder.step(a, '알림 신청 탭에서 밤에는 받지 않게 하거나 신청을 끈다', async (p) => {
        await p.getByRole('tab', { name: '알림 신청' }).click();
        await expectText(p, '모퉁이 낭독극 〈편지들〉');
        await p.getByRole('button', { name: /^끄기/ }).click();
        await expectGone(p.getByRole('tabpanel'), '모퉁이 낭독극 〈편지들〉');
      }, { covers: ['web.alert.list', 'web.alert.off'] });
      await recorder.step(a, '찜한 공연은 홈에서도 보인다', async (p) => {
        await p.goto(web('/'));
        const mine = p.getByRole('region', { name: /찜|관심/ }).first();
        await mine.scrollIntoViewIfNeeded();
        await expectText(mine, '한여름 밤의 꿈');
      }, { covers: ['web.home.likes'] });
    },
  },
  {
    id: 'W05-language-theme',
    app: 'web',
    title: '영어, 일본어, 중국어로 바꾸고 어두운 화면으로 본다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '외국인 팬');
      const footer = (p) => p.getByRole('contentinfo');
      await recorder.step(a, '공연 상세 아래의 언어에서 English를 고른다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        // 언어 링크는 화면이 뜬 뒤 지금 주소의 것으로 바뀐다
        await p.locator('footer a[href*="/en/events/"]').first().waitFor({ state: 'attached' });
        await footer(p).getByRole('link', { name: 'English' }).click();
        await p.waitForURL(/\/en\/events\//);
        await p.getByRole('button', { name: /Book|Get tickets|Reserve/i }).first().waitFor();
      }, { covers: ['web.shell.language', 'web.i18n.en'] });
      await recorder.step(a, '같은 공연을 일본어로 본다', async (p) => {
        await footer(p).getByRole('link', { name: '日本語' }).click();
        await p.waitForURL(/\/ja\/events\//);
      }, { covers: ['web.i18n.ja'] });
      await recorder.step(a, '중국어로 마이 티켓과 도움말을 연다', async (p) => {
        await footer(p).getByRole('link', { name: '中文' }).click();
        await p.waitForURL(/\/zh\/events\//);
        await p.goto(web('/zh/my/tickets'));
        await p.getByRole('heading', { level: 1 }).waitFor();
        await p.goto(web('/zh/help'));
        await p.getByRole('heading', { level: 1 }).waitFor();
      }, { covers: ['web.i18n.zh'] });
      await recorder.step(a, '한국어로 돌아와 다크 모드를 켜면 모든 화면이 어두워진다', async (p) => {
        await footer(p).getByRole('link', { name: '한국어' }).click();
        await p.waitForURL((u) => !/\/(en|ja|zh)\b/.test(u.pathname));
        await footer(p).getByText('다크 모드').click();
        await p.goto(web('/'));
        await p.locator('html[data-theme=dark], html.dark, [data-theme=dark]').first().waitFor({ state: 'attached' });
      }, { covers: ['web.shell.dark'] });
      await recorder.step(a, '없는 주소를 열면 홈으로 가는 길을 알려 준다', async (p) => {
        await p.goto(web('/no-such-page'));
        await expectText(p, '주소를 찾을 수 없습니다');
        await p.getByRole('main').getByRole('link', { name: '홈으로' }).click();
        await p.waitForURL(web('/'));
      }, { covers: ['web.system.not-found'] });
    },
  },
  {
    id: 'W06-help-policy',
    app: 'web',
    title: '도움말과 약관에서 궁금한 것을 찾는다',
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '고객센터에서 "취소"를 찾아 답을 편다', async (p) => {
        await p.goto(web('/help'));
        await p.getByRole('searchbox', { name: '자주 묻는 질문 검색' }).fill('취소');
        await p.getByRole('button', { name: '예매 취소 수수료' }).click();
        await p.getByRole('region', { name: '예매 취소 수수료' }).waitFor();
      }, { covers: ['web.help.faq-search', 'web.help.faq'] });
      await recorder.step(a, '순번 추첨이 어떻게 되는지 직접 섞어 본다', async (p) => {
        await p.goto(web('/help/shuffle'));
        await press(p, '같은 숫자로 다시 계산');
        await expectText(p, /같은 순서|그대로/);
        await press(p, '새 숫자 받기');
        await expectText(p, '새 숫자가 나와 순서가 모두 바뀌었습니다');
      }, { covers: ['web.shuffle.guide'] });
      await recorder.step(a, '이용약관의 목차로 취소와 환불 조항에 바로 간다', async (p) => {
        await p.goto(web('/policy/terms'));
        await p.getByRole('navigation', { name: '목차' }).getByRole('link', { name: /취소와 환불/ }).click();
      }, { covers: ['web.policy.toc'] });
      await recorder.step(a, '이전 버전의 약관을 보고 지금 버전으로 돌아온다', async (p) => {
        await p.getByRole('link', { name: '이전 버전' }).click();
        await p.waitForURL(/version=/);
        await p.getByRole('link', { name: '지금 버전 보기' }).click();
        await p.waitForURL((u) => !u.search.includes('version'));
      }, { covers: ['web.policy.versions'] });
      await recorder.step(a, '문서 고르기로 개인정보 처리방침, 분쟁 해결 기준, 판매 조건을 차례로 연다', async (p) => {
        for (const name of ['개인정보 처리방침', '분쟁 해결 기준', '판매 조건 공통']) {
          await p.getByRole('combobox', { name: '문서' }).click();
          await p.getByRole('option', { name }).click();
          await p.getByRole('heading', { level: 1, name }).waitFor();
        }
      }, { covers: ['web.policy.documents'] });
    },
  },
  {
    id: 'W07-phone-browse',
    app: 'web',
    title: '휴대폰에서 메뉴와 필터를 쓴다',
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      await recorder.step(a, '메뉴를 열어 공연으로 간다', async (p) => {
        await p.goto(web('/'));
        await p.getByRole('button', { name: /메뉴 열기/ }).click();
        await p.getByRole('dialog', { name: '메뉴' }).getByRole('link', { name: '공연', exact: true }).click();
        await p.waitForURL(/\/search/);
      }, { covers: ['web.shell.mobile-menu'] });
      await recorder.step(a, '장르 필터를 시트에서 고른다', async (p) => {
        await p.getByRole('group', { name: '필터' }).getByRole('button', { name: /장르/ }).click();
        const sheet = p.getByRole('dialog', { name: '장르' });
        await clickText(sheet, '연극');
        await p.waitForURL(/genre=theater/);
        await sheet.getByRole('button', { name: '닫기', exact: true }).click();
      }, { covers: ['web.search.mobile-filter'] });
      await recorder.step(a, '돋보기를 눌러 검색하고 취소로 돌아온다', async (p) => {
        await p.goto(web('/'));
        await p.getByRole('button', { name: '검색', exact: true }).click();
        await p.getByRole('combobox', { name: /검색/ }).filter({ visible: true }).first().pressSequentially('밤', { delay: 120 });
        await p.getByRole('option', { name: /한여름/ }).waitFor();
        await p.getByRole('button', { name: '검색 취소' }).click();
      }, { covers: ['web.search.mobile-bar'] });
      await recorder.step(a, '공연을 열어 문자로 공유할 수 있는지 본다', async (p) => {
        await p.goto(web(`/events/${DREAM}`));
        await p.getByRole('button', { name: '공유하기' }).filter({ visible: true }).first().click();
        await p.getByRole('button', { name: /문자 메시지/ }).waitFor();
      }, { covers: ['web.detail.share-sms'] });
      await recorder.step(a, '인앱 브라우저에서 열렸을 때의 안내에서 주소를 복사한다', async (p) => {
        await p.goto(web('/open-in-browser?next=%2Fmy%2Ftickets'));
        await press(p, '다른 브라우저로 열기');
        const copy = p.getByRole('button', { name: '주소 복사' }).filter({ visible: true }).last();
        await copy.click();
        await expectText(p, /복사했습니다/);
      }, { covers: ['web.system.open-in-browser'] });
    },
  },
];
