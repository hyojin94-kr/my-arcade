from argparse import ArgumentParser
from io import BytesIO
from pathlib import Path
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright

parser = ArgumentParser()
parser.add_argument('url')
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--screenshots', type=Path)
args = parser.parse_args()
root = args.url.rstrip('/') + '/'
errors = []


def watch(page):
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.add_init_script('Math.random = () => 0.9999')
    return page


def capture(page, name):
    if args.screenshots:
        from PIL import Image
        args.screenshots.mkdir(parents=True, exist_ok=True)
        Image.open(BytesIO(page.screenshot())).convert('RGB').save(args.screenshots / f'{name}.webp', quality=84, method=6)


def settings(page, total=1, **values):
    page.goto(urljoin(root, 'games/lifeline/'))
    page.locator('#total').select_option(str(total))
    page.get_by_text('커스텀 규칙과 프리셋', exact=True).click()
    for key, value in values.items():
        field = page.locator(f'[data-rule="{key}"]')
        if isinstance(value, bool):
            field.set_checked(value)
        elif isinstance(value, int):
            field.fill(str(value))
        else:
            field.select_option(value)
    page.get_by_role('button', name='게임 시작').click()


def place(page, card, lane=0):
    page.locator(f'#hand [data-card="{card}"]').click()
    page.locator(f'.ll-lane[data-lane="{lane}"]').click()
    expect(page.locator(f'[data-lane="{lane}"] .ll-top .ll-value')).to_have_text(str(card))
    page.mouse.move(5, 58)


def order(page):
    return page.locator('#hand [data-card]').evaluate_all('(cards) => cards.map(card => Number(card.dataset.card))')


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=args.chromium, args=['--no-sandbox'])
    four = {'lines':4,'rises':2,'falls':2,'relay':False,'anchor-0':0,'anchor-1':0,'anchor-2':73,'anchor-3':73}
    for name, width, height in [('desktop',1440,900),('portrait',390,844),('landscape',844,390)]:
        mobile = name!='desktop'
        page = watch(browser.new_page(viewport={'width':width,'height':height},is_mobile=mobile,has_touch=mobile))
        settings(page,total=5,**four)
        expect(page.locator('.ll-lane')).to_have_count(4)
        tops = page.locator('.ll-top').evaluate_all('(cards) => cards.map(card => card.getBoundingClientRect().top)')
        assert len(set(tops))==1
        assert page.evaluate('document.documentElement.scrollWidth === innerWidth && scrollY < 4')
        assert page.locator('#end-turn').bounding_box()['y']+44<=height
        capture(page,name)
        trigger = page.locator('.ll-pile-history').first
        if mobile:
            trigger.tap()
        else:
            trigger.focus()
            page.keyboard.press('Enter')
        expect(page.locator('#pile-history')).to_contain_text('아직 제출된 카드가 없습니다.')
        page.keyboard.press('Escape')
        expect(page.locator('#pile-history')).to_be_hidden()
        if mobile:
            page.locator('#hand [data-card="69"]').tap()
            page.locator('[data-lane="0"]').tap()
            expect(page.locator('[data-lane="0"] .ll-top .ll-value')).to_have_text('69')
        page.close()

    solo = watch(browser.new_page(viewport={'width':1440,'height':900}))
    settings(solo,min=2,reverseGap=2,reverseMode='exact',**four)
    expect(solo.locator('#hand-order')).to_have_value('deal')
    place(solo,69)
    expect(solo.locator('#turn-requirement')).to_have_text('1장 더 제출해야 합니다.')
    expect(solo.locator('#end-turn')).to_be_disabled()
    capture(solo,'minimum-pending')
    solo.locator('[data-card="68"]').click()
    assert solo.locator('[data-lane="0"]').get_attribute('data-kind') is None
    solo.locator('[data-card="67"]').click()
    expect(solo.locator('[data-lane="0"]')).to_have_attribute('data-kind','return')
    capture(solo,'reverse')
    solo.locator('[data-lane="0"]').click()
    expect(solo.locator('[data-lane="0"] .ll-top')).to_have_attribute('data-play','return')
    expect(solo.locator('#turn-requirement')).to_have_text('턴 종료 가능')
    expect(solo.locator('#end-turn')).to_be_enabled()
    capture(solo,'minimum-ready')
    solo.evaluate('window.retained = document.querySelector(\'[data-card="70"]\')')
    solo.locator('#end-turn').click()
    expect(solo.locator('#hand .ll-card[data-fresh]')).to_have_count(2)
    assert sorted(solo.locator('#hand .ll-card[data-fresh]').evaluate_all('(nodes) => nodes.map(n => Number(n.dataset.card))'))==[65,66]
    capture(solo,'refilled')
    assert solo.evaluate('retained === document.querySelector(\'[data-card="70"]\')')
    assert order(solo)==[68,70,71,72,66,65]
    capture(solo,'deal-order')
    solo.locator('[data-card="70"]').click()
    solo.locator('#hand-order').select_option('asc')
    assert order(solo)==[65,66,68,70,71,72]
    expect(solo.locator('[data-card="70"]')).to_have_attribute('aria-pressed','true')
    solo.locator('#hand-order').select_option('desc')
    assert order(solo)==[72,71,70,68,66,65]
    solo.locator('#hand [data-card]').first.wait_for()
    solo.wait_for_function("!document.querySelector('#hand').querySelector(':scope > button').getAnimations().length")
    capture(solo,'sorted')
    solo.reload()
    solo.locator('#resume').click()
    expect(solo.locator('#hand-order')).to_have_value('desc')
    expect(solo.locator('#hand [data-fresh]')).to_have_count(0)
    solo.close()

    empty = watch(browser.new_page())
    settings(empty,first=1,last=4,lines=1,rises=0,falls=1,relay=False,min=2,emptyMin=1,refill='immediate',
             **{'anchor-0':5,'hand-0':3})
    expect(empty.locator('#turn-submissions')).to_contain_text('최소 2장')
    place(empty,4)
    expect(empty.locator('#draw-count')).to_have_text('0')
    expect(empty.locator('#turn-submissions')).to_contain_text('최소 1장')
    expect(empty.locator('#end-turn')).to_be_enabled()
    empty.close()

    context = browser.new_context(viewport={'width':1440,'height':900})
    host, guest = watch(context.new_page()), watch(context.new_page())
    lobby = urljoin(root,'lobby.html?game=lifeline&mode=mock')
    host.goto(lobby)
    host.locator('#nickname').fill('여울')
    host.locator('#create').click()
    code = host.locator('.room-code').inner_text()
    guest.goto(lobby+'&code='+code)
    guest.locator('#nickname').fill('하람')
    guest.locator('#join-form button[type=submit]').click()
    guest.locator('#ready').click()
    host.locator('#ready').click()
    host.locator('#start').click()
    expect(guest.locator('#turn-progress')).to_be_hidden()
    host.locator('#open-signals').click()
    expect(host.locator('#signal-remaining')).to_have_text('남은 신호 1 / 1회')
    host.locator('[data-key="hold"][data-lane="0"]').click()
    expect(guest.locator('[data-slot="0"] .ll-pile-signal')).to_have_attribute('data-owner','0')
    expect(guest.locator('#players [data-seat="0"] .ll-seat-signal')).to_be_visible()
    expect(guest.locator('#messages')).to_contain_text('여울')
    capture(guest,'signal')
    host.locator('#open-signals').click()
    expect(host.locator('#signal-remaining')).to_have_text('남은 신호 0 / 1회')
    expect(host.locator('[data-key="hold"][data-lane="0"]')).to_be_disabled()
    host.keyboard.press('Escape')
    place(host,68)
    host.locator('#end-turn').click()
    expect(guest.locator('#your-turn')).to_be_visible()
    place(guest,67)
    first = guest.locator('[data-lane="0"] .ll-stack-card[data-number="68"]')
    second = guest.locator('[data-lane="0"] .ll-stack-card[data-number="67"]')
    expect(first).to_have_attribute('data-owner','0')
    expect(first).to_have_attribute('data-owner-age','previous')
    expect(second).to_have_attribute('data-owner','1')
    expect(second).to_have_attribute('data-owner-age','current')
    guest.wait_for_function("!document.querySelector('.ll-top[data-recent]')")
    expect(guest.locator('[data-slot="0"] .ll-pile-signal')).to_be_hidden(timeout=5500)
    capture(guest,'card-owners')
    guest.locator('[data-lane="0"]').hover()
    popup = guest.locator('#pile-history')
    expect(popup).to_be_visible()
    expect(popup.locator('li').first).to_contain_text('하람')
    expect(popup.locator('li').first).to_contain_text('68 → 67')
    expect(popup.locator('li').first).to_contain_text('2턴 · 역방향 배치')
    expect(popup.locator('li').nth(1)).to_contain_text('여울')
    capture(guest,'pile-history')
    guest.mouse.move(5,58)
    expect(popup).to_be_hidden()
    guest.reload()
    expect(guest.locator('[data-lane="0"] .ll-top')).to_have_attribute('data-owner','1')
    expect(guest.locator('[data-recent], .ll-submission, #hand [data-fresh]')).to_have_count(0)
    browser.close()
    assert not errors, errors

print('Phase 2 Chromium history, ownership, legal minimums, sort, refill, signals, and responsive layouts passed.')
