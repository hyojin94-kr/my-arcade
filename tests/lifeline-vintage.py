"""Exercise the Survival Vintage release and optionally save screenshots."""
from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

parser = ArgumentParser()
parser.add_argument("site")
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--screenshots", type=Path)
args = parser.parse_args()
site = args.site.rstrip("/") + "/"
if args.screenshots:
    args.screenshots.mkdir(parents=True, exist_ok=True)


def screenshot(page, label):
    if args.screenshots:
        page.evaluate("document.fonts.ready")
        page.screenshot(path=args.screenshots / (label + ".png"), full_page=True, animations="disabled")


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    portal = browser.new_page(viewport={"width": 1440, "height": 1000})
    fixture = """export function createClient() { return {rpc(name,args) {
      return {abortSignal: async () => {
        if (name !== 'arcade_list_rooms' || args.p_game !== null || args.p_include_private)
          return {error:{message:'Unexpected directory query'}};
        window.directoryCalls = (window.directoryCalls ?? 0) + 1;
        return {data:[
          {game:'6nimmt', listed:true, joinable:false,status:'playing',roomName:'테스트 · 젝스님트',participants:2,humans:2,code:'ABCDEF'},
          {game:'lifeline', listed:true, joinable:true,status:'waiting',roomName:'테스트 · 함께 생존',participants:1,humans:3,code:'XYZABC'},
          {game:'lifeline', listed:false, joinable:true,status:'waiting',roomName:'비공개 테스트',participants:1,humans:2,code:'XYZABD'}
        ]};
      }};
    }} }"""
    portal.route("https://cdn.jsdelivr.net/**", lambda route: route.fulfill(content_type="text/javascript", body=fixture))
    portal.clock.install()
    portal.goto(site)
    expect(portal.locator(".featured-controls output")).to_have_text("1 / 2")
    expect(portal.locator("#home-rooms li")).to_have_count(2)
    expect(portal.get_by_text("비공개 테스트")).to_have_count(0)
    target = portal.get_by_role("link", name="입장", exact=True).get_attribute("href")
    assert parse_qs(urlsplit(target).query) == {"game": ["lifeline"], "mode": ["online"], "code": ["XYZABC"]}
    expect(portal.get_by_role("link", name="대기실 보기")).to_have_attribute("href", "./lobby.html")
    portal.clock.fast_forward(5000)
    expect(portal.locator(".featured-controls output")).to_have_text("2 / 2")
    portal.clock.fast_forward(500)
    screenshot(portal, "portal")
    portal.get_by_role("button", name="다음 추천 게임").click()
    expect(portal.locator(".featured-controls output")).to_have_text("1 / 2")
    portal.emulate_media(reduced_motion="reduce")
    portal.clock.fast_forward(10000)
    expect(portal.locator(".featured-controls output")).to_have_text("1 / 2")
    assert portal.evaluate("window.directoryCalls") == 1
    portal.close()

    table = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
    table.add_init_script("Math.random = () => .99999")
    table.goto(site + "games/lifeline/")
    table.locator("[data-rule-editor] summary").click()
    table.locator("[data-preset]").select_option("classic")
    table.locator("[data-preset-load]").click()
    expect(table.locator("[data-rule=lines]")).to_have_value("4")
    expect(table.locator("[data-rule=reverseGap]")).to_have_value("10")
    expect(table.locator("[data-rule=cardCounting]")).not_to_be_checked()
    table.locator("[data-rule=cardCounting]").check()
    table.get_by_role("button", name="게임 시작").click()
    expect(table.locator("#lanes .ll-lane")).to_have_count(4)
    expect(table.locator("#hand [data-card]")).to_have_count(8)
    screenshot(table, "desktop-table")
    panel = table.locator("#card-counting")
    panel.locator("summary").click()
    expect(panel.locator("li")).to_have_count(98)
    expect(panel.locator(".own")).to_have_count(8)
    panel.get_by_role("checkbox").uncheck()
    expect(panel.locator(".own")).to_have_count(0)
    for card in range(92, 98):
        table.locator(f'#hand [data-card="{card}"]').click()
        table.locator('[data-lane="0"]').click()
    expect(panel.locator(".used")).to_have_count(6)
    expect(table.locator('.ll-stack-card[data-number="92"]')).to_have_count(0)
    expect(panel.locator('.used', has_text='92')).to_have_count(1)
    screenshot(table, "counting")
    table.close()

    result = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
    result.add_init_script("""Math.random = () => .99999;
      localStorage.setItem('my-arcade:lifeline:preferences:v1', JSON.stringify({
        rules:{first:0,last:3,handSizes:[2,2,1,1,1],lines:1,rises:0,falls:1,relay:false,anchors:[4],
          min:2,max:2,charging:false,reverse:false,cardCounting:true}
      }));""")
    result.goto(site + "games/lifeline/")
    result.get_by_role("button", name="게임 시작").click()
    result.locator('#hand [data-card="2"]').tap()
    result.locator('[data-lane="0"]').tap()
    expect(result.locator("#result-title")).to_have_text("생존 실패")
    expect(result.locator('#arena .ll-top[data-number="2"]')).to_be_visible()
    expect(result.locator('#final-hands .ll-face[data-number="3"]')).to_be_visible()
    expect(result.locator("#team-result")).to_contain_text("덱 2장")
    expect(result.locator("#player-stats")).to_contain_text("최대 하강 점프")
    expect(result.locator("#turn-actions")).to_be_hidden()
    screenshot(result, "mobile-result")
    result.reload()
    expect(result.locator("#result-title")).to_have_text("생존 실패")
    result.locator("#rematch").tap()
    expect(result.locator("#result")).to_be_hidden()
    expect(result.locator("#card-counting summary")).to_contain_text("0/4장")
    result.set_viewport_size({"width": 844, "height": 390})
    screenshot(result, "mobile-landscape")
    browser.close()
print("Survival Vintage portal, Classic setup, counting, and persistent blocked result passed.")
