from argparse import ArgumentParser
from io import BytesIO
from pathlib import Path
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright

parser = ArgumentParser()
parser.add_argument('url')
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--screenshots', type=Path)
parser.add_argument('--baseline', help='Serve the comparison commit under the same origin to test saved data')
args = parser.parse_args()
root = args.url.rstrip('/') + '/'
errors = []


def watch(page):
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.add_init_script('''
        Math.random = () => 0.9999;
        const key = 'my-arcade:lifeline:preferences:v1';
        localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key) ?? '{}'),motion:'slow'}));
        window.intentPackets = [];
        const send = BroadcastChannel.prototype.postMessage;
        BroadcastChannel.prototype.postMessage = function(data) {
            if (this.name.startsWith('arcade-lifeline-intent:')) intentPackets.push({channel:this.name, data});
            return send.call(this,data);
        };
        window.flights = [];
        const animate = HTMLElement.prototype.animate;
        HTMLElement.prototype.animate = function(frames, timing) {
            if (this.matches('.ll-flight,.ll-turnover,[data-recent]')) {
                flights.push({classes:this.className,card:this.querySelector('.ll-value')?.textContent ?? null,
                    x:parseFloat(this.style.left),y:parseFloat(this.style.top)});
            }
            return animate.call(this,frames,timing);
        };
    ''')
    return page


def capture(page, name, freeze=None):
    if not args.screenshots:
        return
    from PIL import Image
    if freeze:
        page.evaluate('''selector => {
          window.frozen = [...document.querySelectorAll(selector)].flatMap(node => node.getAnimations());
          for (const animation of frozen) {
            animation.pause(); animation.currentTime = animation.effect.getTiming().duration * .44;
          }
        }''', freeze)
    args.screenshots.mkdir(parents=True,exist_ok=True)
    Image.open(BytesIO(page.screenshot())).convert('RGB').save(args.screenshots / f'{name}.webp',quality=84,method=6)
    if freeze:
        page.evaluate('frozen.forEach(animation => animation.play())')


def four_lanes(page, total=5, reverse=False):
    page.goto(urljoin(root,'games/lifeline/'))
    page.locator('#total').select_option(str(total))
    page.get_by_text('커스텀 규칙과 프리셋',exact=True).click()
    for key,value in {'lines':'4','rises':'2','falls':'2','anchor-0':'0','anchor-1':'0','anchor-2':'73','anchor-3':'73'}.items():
        page.locator(f'[data-rule={key}]').fill(value)
    page.locator('[data-rule=relay]').uncheck()
    if reverse:
        page.locator('[data-rule=reverseMode]').select_option('exact')
        page.locator('[data-rule=reverseGap]').fill('2')
    page.get_by_role('button',name='게임 시작').click()
    expect(page.locator('.ll-lane .ll-top')).to_have_count(4)


def center(locator):
    box = locator.bounding_box()
    return box['x']+box['width']/2,box['y']+box['height']/2


def grab(page,card,lane):
    x,y = center(page.locator(f'[data-card="{card}"]'))
    dx,dy = center(page.locator(f'[data-lane="{lane}"] .ll-top'))
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(dx,dy,steps=8)
    expect(page.locator(f'[data-lane="{lane}"]')).to_have_attribute('data-over','')
    return dx,dy


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=args.chromium,args=['--no-sandbox'])
    for name,width,height in [('desktop',1440,900),('portrait',390,844),('landscape',844,390)]:
        page = watch(browser.new_page(viewport={'width':width,'height':height},is_mobile=name!='desktop',has_touch=name!='desktop'))
        four_lanes(page)
        rects = page.locator('.ll-top').evaluate_all('(cards) => cards.map(card => card.getBoundingClientRect().toJSON())')
        assert len({round(rect['top']) for rect in rects})==1
        assert all(abs(rect['width']/rect['height']-5/7)<.025 for rect in rects)
        assert page.locator('.ll-top').evaluate_all('(cards) => new Set(cards.map(card => getComputedStyle(card).backgroundImage)).size')==1
        assert page.evaluate('document.documentElement.scrollWidth === innerWidth && scrollY < 4')
        assert page.locator('#turn-actions').bounding_box()['y']+44<=height
        expect(page.locator('#own-seat [data-seat="0"]')).to_have_attribute('aria-current','true')
        expect(page.locator('#draw-count')).to_have_text('52')
        capture(page,name)
        if name=='desktop':
            page.locator('[data-card="69"]').click()
            expect(page.locator('[data-card="69"]')).to_have_attribute('aria-pressed','true')
            capture(page,'selected')
            grab(page,69,0)
            capture(page,'drag')
            page.mouse.move(9,95,steps=6)
            page.mouse.up()
            expect(page.locator('.ll-held-card')).to_have_count(0)
            expect(page.locator('[data-lane="0"] .ll-top')).to_contain_text('0')
            for card in [69,70,71]:
                if page.locator(f'[data-card="{card}"]').get_attribute('aria-pressed')!='true':
                    page.locator(f'[data-card="{card}"]').click()
                page.locator('[data-lane="0"]').click()
                expect(page.locator('[data-lane="0"] .ll-top')).to_contain_text(str(card))
            expect(page.locator('[data-lane="0"] .ll-stack-card')).to_have_count(4)
            capture(page,'stack')
            page.locator('#end-turn').click()
            page.wait_for_function("flights.filter(f => f.classes.includes('ll-submission')).length >= 4")
            capture(page,'npc',freeze='.ll-submission')
            expect(page.locator('#turn-title')).to_contain_text('6턴')
            page.wait_for_function("flights.filter(f => f.classes.includes('ll-submission')).length >= 7")
            assert len({flight['y'] for flight in page.evaluate("flights.filter(f => f.classes.includes('ll-submission'))")[3:]})>=2
        if name=='landscape':
            client = page.context.new_cdp_session(page)
            sx,sy = center(page.locator('[data-card="69"]'))
            tx,ty = center(page.locator('[data-lane="0"] .ll-top'))
            client.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':sx,'y':sy}]})
            for step in range(1,7):
                client.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':sx+(tx-sx)*step/6,'y':sy+(ty-sy)*step/6}]})
            expect(page.locator('[data-lane="0"]')).to_have_attribute('data-over','')
            client.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
            expect(page.locator('[data-lane="0"] .ll-top')).to_contain_text('69')
        page.close()

    solo = watch(browser.new_page(viewport={'width':1440,'height':900}))
    four_lanes(solo,total=1,reverse=True)
    solo.evaluate('window.retained = document.querySelector(\'[data-card="70"]\')')
    solo.locator('[data-card="69"]').click()
    solo.locator('[data-lane="0"]').click()
    expect(solo.locator('[data-lane="0"] .ll-top')).to_contain_text('69')
    solo.locator('[data-card="67"]').click()
    expect(solo.locator('[data-lane="0"]')).to_have_attribute('data-kind','return')
    capture(solo,'reverse')
    solo.locator('[data-lane="0"]').click()
    expect(solo.locator('[data-lane="0"] .ll-top')).to_have_attribute('data-play','return')
    solo.locator('#end-turn').click()
    expect(solo.locator('.ll-flight.ll-drawing').first).to_be_attached()
    assert solo.evaluate('retained === document.querySelector(\'[data-card="70"]\')')
    capture(solo,'draw',freeze='.ll-drawing')
    solo.wait_for_function("document.querySelector('.ll-turnover')")
    capture(solo,'flip',freeze='.ll-turnover')
    expect(solo.locator('[data-card="66"]')).to_be_visible()
    expect(solo.locator('#draw-count')).to_have_text('64')
    solo.close()

    context = browser.new_context(viewport={'width':1440,'height':900})
    host = watch(context.new_page())
    guest = watch(context.new_page())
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
    expect(guest.locator('#hand [data-card]')).to_have_count(5)
    assert guest.locator('[data-card="68"]').count()==0
    x,y = grab(host,68,0)
    candidate = guest.locator('[data-lane="0"] .ll-intent')
    expect(candidate).to_be_visible()
    expect(candidate).to_have_attribute('data-owner','0')
    assert candidate.locator('.ll-face').count()==0
    capture(guest,'preview')
    host.mouse.move(x+3,y+4,steps=4)
    host.wait_for_timeout(240)
    packets = host.evaluate('intentPackets.map(packet => packet.data)')
    assert len(packets)==1 and set(packets[0])=={'roomId','matchId','playerId','turn','lane'} and packets[0]['lane']==0
    rx,ry = center(host.locator('[data-lane="2"] .ll-top'))
    host.mouse.move(rx,ry,steps=12)
    alternate = guest.locator('[data-lane="2"] .ll-intent')
    expect(alternate).to_be_visible()
    expect(candidate).to_be_hidden()
    expect(alternate).to_be_hidden(timeout=2700)
    host.mouse.move(x,y,steps=12)
    expect(candidate).to_be_visible()
    host.mouse.up()
    expect(candidate).to_be_hidden()
    expect(guest.locator('.ll-submission').first).to_be_attached()
    flight = guest.evaluate("flights.find(f => f.classes.includes('ll-submission'))")
    seat_x,seat_y = center(guest.locator('#players [data-seat="0"]'))
    assert flight['card']=='68' and abs(flight['x']-seat_x)<40 and abs(flight['y']-seat_y)<50
    capture(guest,'opponent',freeze='.ll-submission')
    guest.wait_for_function("document.querySelector('.ll-top[data-recent]')")
    capture(guest,'landing',freeze='[data-recent]')
    host.evaluate('''() => {
        const {channel,data} = intentPackets[0];
        const other = new BroadcastChannel(channel);
        other.postMessage({...data,lane:2,card:72});
        other.close();
    }''')
    guest.wait_for_timeout(210)
    expect(guest.locator('.ll-intent:visible')).to_have_count(0)
    guest.reload()
    expect(guest.locator('[data-lane="0"] .ll-top')).to_contain_text('68')
    expect(guest.locator('.ll-submission')).to_have_count(0)
    assert guest.evaluate('flights.length')==0
    if args.baseline:
        compatibility = watch(browser.new_page())
        before = args.baseline.rstrip('/') + '/'
        compatibility.goto(urljoin(before,'games/lifeline/'))
        compatibility.get_by_text('커스텀 규칙과 프리셋',exact=True).click()
        compatibility.locator('[data-rule=reverseMode]').select_option('exact')
        compatibility.locator('[data-rule=reverseGap]').fill('2')
        compatibility.locator('[data-preset-name]').fill('Phase 1 이전')
        compatibility.locator('[data-preset-save]').click()
        compatibility.get_by_role('button',name='게임 시작').click()
        compatibility.locator('[data-card="67"]').click()
        compatibility.locator('[data-lane="0"]').click()
        compatibility.goto(urljoin(root,'games/lifeline/'))
        compatibility.get_by_text('커스텀 규칙과 프리셋',exact=True).click()
        compatibility.locator('[data-preset]').select_option(label='Phase 1 이전')
        compatibility.locator('[data-preset-load]').click()
        expect(compatibility.locator('[data-rule=reverseMode]')).to_have_value('exact')
        expect(compatibility.locator('[data-rule=reverseGap]')).to_have_value('2')
        compatibility.locator('#resume').click()
        expect(compatibility.locator('[data-lane="0"] .ll-top')).to_contain_text('67')
        assert compatibility.evaluate('flights.length')==0
    browser.close()
    assert not errors,errors

print('Phase 1 Chromium layouts, input, NPC and opponent motion, draw, preview isolation, and restore passed.')
