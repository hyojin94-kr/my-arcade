"""Chromium local, responsive, transition, and two-tab Mock checks for Linkline."""
from argparse import ArgumentParser
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


parser = ArgumentParser(description=__doc__)
parser.add_argument("root")
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--screenshots", type=Path)
args = parser.parse_args()
root = args.root.rstrip("/") + "/"
game = root + "games/the-game/"


def shot(page, name):
    if args.screenshots:
        args.screenshots.mkdir(exist_ok=True, parents=True)
        page.screenshot(path=args.screenshots / f"{name}.png", animations="disabled",mask=[page.locator(".room-code")])


def setup(context):
    page = context.new_page()
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.goto(game)
    expect(page.locator("#setup")).to_be_visible()
    return page


def start(page, total=1, humans=1):
    page.select_option("#total", str(total))
    page.select_option("#humans", str(humans))
    page.locator('#setup button[type="submit"]').click()
    expect(page.locator("#arena")).to_be_visible()


def choose_first(page):
    card = page.locator("#hand button").first
    card.click()
    page.locator("#lanes [data-kind]").first.click()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium)
    page_errors = []

    context = browser.new_context(viewport={"width":1440,"height":1000}, reduced_motion="reduce")
    resources = []
    context.on("request", lambda request: resources.append(request.url))
    page = setup(context)
    assert not any("/games/6nimmt/" in url for url in resources)
    shot(page, "entry")
    page.locator("#setup-title").evaluate("(el) => el.scrollIntoView({block:'start'})")
    shot(page, "setup")
    start(page)
    expect(page.locator("#hand button")).to_have_count(6)
    expect(page.locator("#lanes button")).to_have_count(3)
    expect(page.locator("#end-turn")).to_be_disabled()
    page.locator("#hand button").first.focus()
    page.keyboard.press("Enter")
    page.keyboard.press("1")
    expect(page.locator("#turn-progress")).to_contain_text("1/3")
    page.reload()
    page.click("#resume")
    expect(page.locator("#hand button")).to_have_count(5)
    expect(page.locator("#turn-progress")).to_contain_text("1/3")
    page.click("#end-turn")
    expect(page.locator("#hand button")).to_have_count(6)
    shot(page, "desktop")
    context.close()

    moving = browser.new_context(viewport={"width":1280,"height":900},reduced_motion="no-preference")
    drag = setup(moving)
    start(drag)
    drag.locator("#hand button").first.drag_to(drag.locator('#lanes [data-lane="0"]'))
    expect(drag.locator("#turn-progress")).to_contain_text("1/3")
    expect(drag.locator(".ll-ghost")).to_have_count(0)
    moving.close()

    for label,width,height in [("portrait",390,844),("landscape",844,390)]:
        context = browser.new_context(
            viewport={"width":width,"height":height},
            is_mobile=True,has_touch=True,reduced_motion="reduce",
        )
        page = setup(context)
        start(page,3,2)
        expect(page.locator("#handoff")).to_be_visible()
        expect(page.locator("#hand button")).to_have_count(0)
        page.tap("#reveal")
        expect(page.locator("#hand button")).to_have_count(4)
        page.locator("#hand button").first.tap()
        page.locator("#lanes [data-kind]").first.tap()
        page.evaluate("window.scrollTo(0,0)")
        shot(page,label)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.tap("#end-turn")
        expect(page.locator("#handoff")).to_be_visible()
        expect(page.locator("#hand button")).to_have_count(0)
        page.tap("#reveal")
        expect(page.locator("#turn-title")).to_contain_text("플레이어 2")
        context.close()

    context = browser.new_context(viewport={"width":1280,"height":900},reduced_motion="reduce")
    page = setup(context)
    page.goto(game+"?tutorial=1")
    expect(page.locator("#lesson-count")).to_have_text("연습 1 / 8")
    page.locator("#lesson-choices button").nth(1).click()
    expect(page.locator("#lesson-next")).to_be_disabled()
    for step,choice in enumerate([0,2,1,0,0,0,0,0]):
        page.locator("#lesson-choices button").nth(choice).click()
        expect(page.locator("#feedback")).to_have_text("맞았습니다.")
        if step==3:
            shot(page,"tutorial")
        if step<7:
            page.click("#lesson-next")
    expect(page.locator("#lesson-start")).to_be_visible()

    # Generate legitimate near-end positions in the engine and restore them with the regular UI.
    for outcome in ("return","cleared","blocked"):
        page.goto(game)
        fixture = page.evaluate("""async expected => {
            const rules = await import('./rules.js');
            const npc = await import('./npc.js');
            for (let seed=601;seed<720;seed++) {
              const state=rules.newMatch('screen-'+seed,[{id:'human',name:'플레이어',level:'human'}],{},rules.seeded(seed),Date.now());
              while(!state.result) {
                const before=structuredClone(state);
                const action=npc.automatedAction(rules.projection(state,'human'),'hard');
                rules.applyAction(state,'human',action,Date.now());
                if(state.result===expected || expected==='return' && state.history.length>before.history.length && state.history.at(-1).kind===expected) {
                  localStorage.setItem('my-arcade:the-game:match:v1',JSON.stringify({state:before}));
                  return action;
                }
              }
            }
            throw new Error('Missing ending fixture');
        }""", outcome)
        page.reload()
        page.click("#resume")
        shot(page,"late-"+outcome)
        if fixture["type"]=="place":
            page.locator(f'#hand [data-card="{fixture["card"]}"]').click()
            page.locator(f'#lanes [data-lane="{fixture["lane"]}"]').click()
        else:
            page.click("#end-turn")
        if outcome=="return":
            expect(page.locator("#last-event")).to_contain_text("되돌리기")
            shot(page,"return")
            continue
        expect(page.locator("#result")).to_be_visible()
        shot(page,outcome)
        page.click("#rematch")
        expect(page.locator("#arena")).to_be_visible()
        expect(page.locator("#turn-title")).to_contain_text("1턴")
    context.close()

    context = browser.new_context(viewport={"width":1366,"height":900},reduced_motion="reduce")
    host = context.new_page()
    host.goto(root+"lobby.html?game=the-game&mode=mock")
    expect(host.locator("#game-select")).to_have_value("the-game")
    expect(host.locator("#room-preset")).to_have_count(0)
    host.fill("#nickname","검증 호스트")
    host.click("#create")
    expect(host.locator("#room")).to_be_visible()
    shot(host,"mock-lobby")
    guest = context.new_page()
    guest.goto(host.url)
    guest.fill("#nickname","검증 손님")
    guest.locator("#join-form button").click()
    expect(host.locator("#room .members li")).to_have_count(2)
    host.click("#ready")
    guest.click("#ready")
    expect(host.locator("#start")).to_be_enabled()
    host.click("#start")
    expect(host.locator("#hand button")).to_have_count(5)
    expect(guest.locator("#hand button")).to_have_count(5)
    expect(guest.locator("#hand button").first).to_be_disabled()
    h,g = [set(page.locator("#hand button").all_text_contents()) for page in (host,guest)]
    assert h.isdisjoint(g)
    guest.reload()
    expect(guest.locator("#hand button")).to_have_count(5)
    assert set(guest.locator("#hand button").all_text_contents())==g
    guest.click("#open-signals")
    guest.locator('#signal-options [data-key="hold"][data-lane="1"]').click()
    expect(host.locator("#messages")).to_contain_text("이 줄을 유지해 주세요")
    shot(host,"signals")
    choose_first(host)
    expect(guest.locator("#last-event")).to_contain_text("일반 배치")
    host.click("#end-turn")
    expect(guest.locator("#hand button").first).to_be_enabled()
    context.close()
    browser.close()
    assert not page_errors,page_errors

print("Linkline browser scenarios passed")
