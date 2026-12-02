"""Headless static-site smoke tests. Pass a root URL ending in /."""
from argparse import ArgumentParser
from contextlib import contextmanager
from pathlib import Path
import json
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


parser = ArgumentParser(description=__doc__)
parser.add_argument("url")
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--screenshots", type=Path)
parser.add_argument("--check-core", action="store_true")
parser.add_argument("--previous-url", help="Exercise assets cached from this deployment during a rollout")
args = parser.parse_args()
root = args.url.rstrip("/") + "/"
prefix = urlsplit(root).path
measurements = {}


@contextmanager
def page_for(browser, viewport=None):
    context = browser.new_context(
        viewport=viewport or {"width": 1366, "height": 900},
        has_touch=bool(viewport),
        reduced_motion="reduce",
        locale="ko-KR",
    )
    context.add_init_script("""
      let seed = 20261201;
      Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
    """)
    errors = []

    def monitor(page):
        page.on("pageerror", lambda error: errors.append(str(error)))

    context.on("page", monitor)
    try:
        yield context, context.new_page()
        assert not errors, errors
    finally:
        context.close()


def capture(page, name):
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=args.screenshots / f"{name}.png", animations="disabled", mask=[page.locator(".room-code")])


def measure(page, name):
    entries = page.evaluate("""() => [performance.getEntriesByType('navigation')[0],
      ...performance.getEntriesByType('resource')].map(e => ({url:e.name, bytes:e.decodedBodySize}))""")
    local = {urlsplit(e["url"]).path.removeprefix(prefix): e["bytes"] for e in entries
             if e["url"].startswith(root)}
    measurements[name] = {
        "resources": len(local),
        "decoded_bytes": sum(local.values()),
        "js_resources": sum(path.endswith(".js") for path in local),
        "js_decoded_bytes": sum(size for path, size in local.items() if path.endswith(".js")),
    }
    return local


def open_page(page, suffix=""):
    page.goto(root + suffix, wait_until="networkidle")


def start(page, mode, preset="normal"):
    expect(page.locator("#setup")).to_be_visible()
    page.select_option("#mode", mode)
    page.select_option("#local-preset", preset)
    page.locator("#setup-form").get_by_role("button", name="게임 시작").click()
    expect(page.locator("#game")).to_be_visible()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
    with page_for(browser) as (_, page):
        open_page(page)
        expect(page.locator("#count")).to_have_text("2개 게임")
        assert not any(path.startswith("games/") and path.endswith(".js") for path in measure(page, "portal"))
        capture(page, "portal")
        page.locator("#featured").get_by_role("link", name="게임 시작").click()
        expect(page.locator("#setup")).to_be_visible()
        page.wait_for_load_state("networkidle")
        measure(page, "offline_setup")
        capture(page, "setup")
        page.reload()
        start(page, "single", "chaos")
        expect(page.locator("#board > *")).to_have_count(4)
        expect(page.locator("#scores .score")).to_have_count(6)
        capture(page, "single")
        reveal_card = page.locator('[data-action="select"]').first
        reveal_card.click()
        expect(page.locator("#player-guide")).to_be_visible()
        page.locator("#confirm-pick").click()
        expect(page.locator("#phase-status")).not_to_have_text("카드 선택", timeout=6000)
        page.on("dialog", lambda dialog: dialog.accept())
        page.locator("#open-tools").click()
        page.locator("#reset").click()
        expect(page.locator("#setup")).to_be_visible()
        start(page, "local")
        expect(page.locator('[data-action="hand"]')).to_be_visible()
        page.locator('[data-action="hand"]').click()
        expect(page.locator('[data-action="select"]').first).to_be_visible()
        page.locator('a.brand').click()
        expect(page.locator("#count")).to_have_text("2개 게임")
        open_page(page, "games/6nimmt/tutorial.html")
        expect(page.locator("#lesson-title")).to_have_text("카드 숫자와 벌점")
        page.locator("#lesson-next").click()
        expect(page.locator("[data-lesson-card]").first).to_be_visible()

    for name, viewport in [("portrait", {"width": 390, "height": 844}),
                           ("landscape", {"width": 844, "height": 390})]:
        with page_for(browser, viewport) as (_, page):
            open_page(page, "games/6nimmt/")
            start(page, "single")
            expect(page.locator("html")).to_have_attribute("data-layout", name)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            capture(page, name)

    with page_for(browser) as (context, host):
        open_page(host, "lobby.html?game=6nimmt&mode=mock")
        expect(host.locator("#room-preset")).to_be_visible()
        lobby_assets = measure(host, "mock_lobby")
        if args.check_core:
            assert {"games/6nimmt/rules.js", "games/6nimmt/mock-room.js", "games/6nimmt/play.js", "games/6nimmt/play-cinematic.js"}.isdisjoint(lobby_assets)
        capture(host, "lobby")
        host.fill("#nickname", "방장")
        host.fill("#room-name", "회귀 테스트")
        host.check("#room-listed")
        host.select_option("#room-preset", "hardcore")
        host.click("#create")
        expect(host.locator("#room")).to_be_visible()
        expect(host.locator("#room")).to_contain_text("하드코어")
        invite = host.url
        host.select_option("#round-count", "2")
        host.check("#replace-missing")
        host.locator("#room-settings").get_by_role("button", name="설정 저장").click()
        expect(host.locator("#room")).to_contain_text("2라운드")
        capture(host, "host")
        guest = context.new_page()
        guest.goto(invite)
        guest.fill("#nickname", "손님")
        guest.locator("#join-form").get_by_role("button", name="참가").click()
        expect(guest.locator("#room")).to_contain_text("방장")
        host.click("#ready")
        guest.click("#ready")
        expect(host.locator("#start")).to_be_enabled()
        host.click("#start")
        for player in (host, guest):
            expect(player.locator("#game")).to_be_visible()
            expect(player.locator("#countdown")).to_be_visible()
        host.reload()
        expect(host.locator("#game")).to_be_visible()
        expect(host.locator("#phase-status")).to_have_text("카드 선택")
        expect(host.locator("#reaction-panel")).to_be_visible()
        host.locator("#open-tools").click()
        expect(host.locator("#fixed-speed")).to_have_text("하드코어 · 빠른 속도")
        host.locator("#game-tools").get_by_role("button", name="닫기").click()
        host.locator("#reaction-toggle").click()
        host.locator('#reaction-buttons [data-emoji="smile"]').click()
        expect(guest.locator('[data-emoji="smile"].seat-reaction')).to_be_visible()
        host.on("dialog", lambda dialog: dialog.accept())
        host.locator("#open-tools").click()
        host.locator("#close-room").click()
        expect(guest.locator("#error")).to_have_text("이 방이 폐쇄되어 대기실로 돌아왔습니다.")
    with page_for(browser) as (context, page):
        open_page(page, "games/6nimmt/")
        cdp = context.new_cdp_session(page)

        def heap_after_gc():
            cdp.send("HeapProfiler.collectGarbage")
            return cdp.send("Runtime.getHeapUsage")["usedSize"]

        page.on("dialog", lambda dialog: dialog.accept())
        samples = []
        for _ in range(5):
            start(page, "single")
            page.locator("#open-tools").click()
            page.locator("#reset").click()
            expect(page.locator("#setup")).to_be_visible()
            samples.append(heap_after_gc())
        measurements["reset_js_heap_bytes"] = samples

    if args.check_core:
        with page_for(browser) as (context, host):
            def extend_catalog(route):
                response = route.fetch()
                route.fulfill(response=response, body=response.text() + """
                  games.push({
                    id:'fixture', status:'released', name:'테스트 게임',
                    modes:{ online:true }, path:'./games/fixture/',
                    loadMock:() => import('../games/fixture/mock.js'),
                  });
                """)

            host.route("**/shared/game-catalog.js", extend_catalog)
            host.route("**/games/fixture/mock.js", lambda route: route.fulfill(
                content_type="text/javascript", body="""
                  export const createSettings = () => ({ humans:1, target:7 });
                  export function start(room) { room.match = { id:'fixture-match' }; }
                """))
            host.route("**/games/fixture/**", lambda route: route.fallback() if
                       route.request.url.endswith("mock.js") else route.fulfill(
                           content_type="text/html; charset=utf-8", body="<h1>테스트 진입점</h1>"))
            open_page(host, "lobby.html?game=fixture&mode=mock")
            expect(host.locator("#game-select")).to_have_value("fixture")
            expect(host.locator("#room-preset")).to_have_count(0)
            host.fill("#nickname", "검증")
            host.click("#create")
            expect(host.locator("#room")).to_be_visible()
            host.click("#ready")
            expect(host.locator("#start")).to_be_enabled()
            paths = measure(host, "fixture_lobby")
            assert "games/fixture/mock.js" in paths
            assert not any(path.startswith("games/6nimmt/") for path in paths)
            host.click("#start")
            expect(host.get_by_role("heading", name="테스트 진입점")).to_be_visible()
            assert "game=fixture" in host.url and "/games/fixture/" in host.url
    if args.previous_url:
        previous = args.previous_url.rstrip("/") + "/"

        def use_cached(page, *paths):
            for path in paths:
                def serve(route, _request, path=path):
                    response = route.fetch(url=previous + path)
                    assert response.ok, response.status
                    route.fulfill(response=response)
                page.route(lambda url, path=path: not urlsplit(url).query and urlsplit(url).path == urlsplit(root + path).path, serve)

        with page_for(browser) as (_, page):
            use_cached(page, "games/6nimmt/")
            open_page(page, "games/6nimmt/")
            start(page, "single", "chaos")
            if page.locator("#item-toggle").count():
                expect(page.locator("#item-toggle")).to_be_visible()
                page.locator("#item-toggle").click()
                expect(page.locator("#item-dialog")).to_be_visible()
            else:
                expect(page.locator("#item-inventory button").first).to_be_visible()

        for path in ["games/6nimmt/presentation.js", "games/6nimmt/tutorial.js", "shared/portal.js", "shared/preferences.js"]:
            with page_for(browser) as (_, page):
                use_cached(page, path)
                if path.endswith("presentation.js") or path.endswith("preferences.js"):
                    open_page(page, "games/6nimmt/")
                    expect(page.locator("#speed")).to_have_value("1500")
                    start(page, "single")
                elif path.endswith("tutorial.js"):
                    open_page(page, "games/6nimmt/tutorial.html")
                    expect(page.locator("#lesson-title")).to_have_text("카드 숫자와 벌점")
                else:
                    open_page(page)
                    expect(page.locator(".game-tile").filter(has_text="젝스님트")).to_contain_text("싱글 · 로컬 · 온라인")

        for cached_ui in [False, True]:
            with page_for(browser) as (_, page):
                use_cached(page, "lobby.html")
                if cached_ui:
                    use_cached(page, "shared/lobby-ui.js", "shared/mock.js")
                open_page(page, "lobby.html?game=6nimmt&mode=mock")
                expect(page.locator("#room-preset")).to_be_visible()
                page.fill("#nickname", "캐시 검증")
                page.select_option("#room-preset", "hardcore")
                page.click("#create")
                expect(page.locator("#room")).to_contain_text("하드코어")

    browser.close()

print(json.dumps(measurements, ensure_ascii=False, indent=2))
