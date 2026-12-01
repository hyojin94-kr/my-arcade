from argparse import ArgumentParser
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright

parser = ArgumentParser()
parser.add_argument('url')
parser.add_argument('--chromium', default='/usr/bin/chromium')
args = parser.parse_args()
arcade = args.url.rstrip('/') + '/'
errors = []


def watch(page):
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)
    page.add_init_script('Math.random = () => 0.9999')
    return page


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=args.chromium, args=['--no-sandbox'])
    local = watch(browser.new_page(viewport={'width': 1280, 'height': 900}))
    local.goto(urljoin(arcade, 'games/lifeline/'))
    local.get_by_role('button', name='게임 시작').click()
    expect(local.locator('.ll-lane')).to_have_count(3)
    expect(local.locator('#hand [data-card]')).to_have_count(6)
    local.locator('#hand [data-card="67"]').click()
    expect(local.locator('[data-lane="0"]')).to_have_attribute('data-kind', 'forward')
    local.keyboard.press('1')
    expect(local.locator('[data-lane="0"] .ll-value')).to_have_text('67')
    local.locator('#end-turn').click()
    local.reload()
    local.locator('#resume').click()
    expect(local.locator('#turn-title')).to_contain_text('2턴')
    local.locator('#open-tools').click()
    local.locator('#home-back').click()
    local.get_by_text('커스텀 규칙과 프리셋', exact=True).click()
    local.locator('[data-rule=lines]').fill('4')
    local.get_by_role('button', name='게임 시작').click()
    expect(local.locator('#feedback')).to_contain_text('합이 전체 줄 수')
    local.locator('[data-preset-reset]').click()
    for key, value in {'first':'0','last':'3','lines':'1','rises':'0','anchor-0':'4','hand-0':'2'}.items():
        local.locator(f'[data-rule={key}]').fill(value)
    for key in ['relay','reverse','charging','signaling']:
        local.locator(f'[data-rule={key}]').uncheck()
    local.locator('[data-rule=refill]').select_option('immediate')
    local.locator('[data-preset-name]').fill('테스트 규칙')
    local.locator('[data-preset-save]').click()
    expect(local.locator('[data-rules-status]')).to_contain_text('저장했습니다')
    local.reload()
    local.get_by_text('커스텀 규칙과 프리셋', exact=True).click()
    local.locator('[data-preset]').select_option(label='테스트 규칙')
    local.locator('[data-preset-load]').click()
    expect(local.locator('[data-rule=charging]')).not_to_be_checked()
    local.get_by_role('button', name='게임 시작').click()
    expect(local.locator('.ll-lane')).to_have_count(1)
    expect(local.locator('#deadline')).to_have_count(0)
    expect(local.locator('#metrics')).not_to_contain_text('충전')
    expect(local.locator('#open-signals')).to_be_hidden()
    local.locator('[data-card="3"]').drag_to(local.locator('[data-lane="0"]'))
    expect(local.locator('[data-lane="0"] .ll-value')).to_have_text('3')
    for card in [2,1,0]:
        if not local.locator('[data-lane="0"]').is_enabled():
            local.locator('#end-turn').click()
        local.locator(f'[data-card="{card}"]').click()
        local.locator('[data-lane="0"]').click()
    expect(local.locator('#result-title')).to_have_text('모든 연결 완성')
    expect(local.locator('#result-detail')).to_contain_text('4/4장 제출')

    mobile = watch(browser.new_page(viewport={'width':390,'height':844},has_touch=True,is_mobile=True))
    mobile.goto(urljoin(arcade, 'games/lifeline/'))
    mobile.locator('#total').select_option('2')
    mobile.get_by_role('button', name='게임 시작').tap()
    mobile.locator('#hand button').first.tap()
    mobile.locator('[data-lane="0"]').tap()
    mobile.locator('#end-turn').tap()
    expect(mobile.locator('#turn-title')).to_contain_text('3턴')
    expect(mobile.locator('#players')).to_contain_text('NPC')
    for width, height in [(390,844),(844,390)]:
        mobile.set_viewport_size({'width':width,'height':height})
        mobile.wait_for_function(f'window.innerWidth === {width}')
        assert mobile.evaluate('document.documentElement.scrollWidth === innerWidth')
    mobile.wait_for_function('document.querySelector(".ll-table").getBoundingClientRect().right < document.querySelector(".ll-hand-panel").getBoundingClientRect().left')

    context = browser.new_context()
    host = watch(context.new_page())
    guest = watch(context.new_page())
    lobby = urljoin(arcade,'lobby.html?game=lifeline&mode=mock')
    host.goto(lobby)
    host.locator('#nickname').fill('방장')
    host.locator('#create').click()
    code = host.locator('.room-code').inner_text()
    guest.goto(lobby + '&code=' + code)
    guest.locator('#nickname').fill('참가자')
    guest.locator('#join-form button[type=submit]').click()
    expect(guest.locator('.room-code')).to_have_text(code)
    expect(guest.locator('#room-settings')).to_have_count(0)
    host.locator('#room-settings').get_by_text('커스텀 규칙과 프리셋',exact=True).click()
    host.locator('#room-settings [data-rule=signaling]').uncheck()
    host.get_by_role('button', name='설정 저장').click()
    guest.get_by_text('적용 중인 규칙',exact=True).click()
    expect(guest.get_by_text('협력 신호 꺼짐',exact=False)).to_be_visible()
    guest.locator('#ready').click()
    host.locator('#ready').click()
    host.locator('#start').click()
    expect(host.locator('#turn-title')).to_contain_text('1턴')
    expect(guest.locator('#turn-title')).to_contain_text('1턴')
    host_cards = set(host.locator('#hand button').all_text_contents())
    guest_cards = set(guest.locator('#hand button').all_text_contents())
    assert len(host_cards) == len(guest_cards) == 5 and host_cards.isdisjoint(guest_cards)
    host.locator('#hand button').first.click()
    host.locator('[data-lane="0"]').click()
    host.locator('#end-turn').click()
    expect(guest.locator('#turn-title')).to_contain_text('2턴')
    guest.reload()
    expect(guest.locator('#turn-title')).to_contain_text('2턴')
    assert set(guest.locator('#hand button').all_text_contents()) == guest_cards
    browser.close()
    assert not errors, errors

print('Lifeline Chromium desktop, touch portrait/landscape, NPC, presets, save/resume and two-tab Mock passed.')
