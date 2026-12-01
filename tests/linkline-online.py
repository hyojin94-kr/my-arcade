"""Run Linkline through the Supabase SDK with an isolated loopback backend."""
from argparse import ArgumentParser
import json
import os
from subprocess import check_output
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def local_url(value):
    url = urlsplit(value)
    if url.scheme != "http" or url.hostname != "127.0.0.1":
        raise ValueError("This test requires a loopback URL")
    return value.rstrip("/")


parser = ArgumentParser(description=__doc__)
parser.add_argument("site", type=local_url)
parser.add_argument("api", type=local_url)
parser.add_argument("--cdn-via-curl", action="store_true")
args = parser.parse_args()
config = json.dumps({"supabaseUrl":args.api,"publishableKey":os.environ["ARCADE_TEST_SUPABASE_ANON_KEY"]})

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/chromium")
    errors = []
    sdk_cache = {}

    def sdk_module(route):
        url = route.request.url
        if url not in sdk_cache:
            sdk_cache[url] = check_output(["curl","-fsS","--max-time","15",url])
        route.fulfill(content_type="text/javascript",body=sdk_cache[url])

    def player():
        context = browser.new_context(reduced_motion="reduce")
        context.route("https://*.supabase.co/**",lambda route:route.abort())
        context.route_web_socket("wss://*.supabase.co/**",lambda sock:sock.close())
        if args.cdn_via_curl:
            context.route("https://cdn.jsdelivr.net/**",sdk_module)
        context.route(args.site+"/shared/config.js",lambda route:route.fulfill(
            content_type="text/javascript",
            body=f"export const config={config};export const onlineConfigured=true;",
        ))
        page = context.new_page()
        page.on("pageerror",lambda error:errors.append(str(error)))
        return page

    host,guest = player(),player()
    host.goto(args.site+"/lobby.html?game=the-game&mode=online")
    expect(host.locator("#game-select")).to_have_value("the-game")
    host.fill("#nickname","온라인 방장")
    host.click("#create")
    expect(host.locator("#room-state")).to_have_text("실시간 연결됨",timeout=15000)
    guest.goto(host.url)
    guest.fill("#nickname","온라인 손님")
    guest.locator("#join-form button").click()
    expect(host.locator("#room .members li")).to_have_count(2)
    guest.click("#ready")
    host.click("#ready")
    expect(host.locator("#start")).to_be_enabled()
    host.click("#start")
    expect(host.locator("#hand button")).to_have_count(5,timeout=20000)
    expect(guest.locator("#connection-status")).to_have_text("온라인 연결됨",timeout=15000)
    expect(guest.locator("#hand button")).to_have_count(5,timeout=20000)
    hands = [set(page.locator("#hand button").all_text_contents()) for page in (host,guest)]
    assert hands[0].isdisjoint(hands[1])
    guest.reload()
    expect(guest.locator("#hand button")).to_have_count(5,timeout=20000)
    assert set(guest.locator("#hand button").all_text_contents())==hands[1]
    guest.click("#open-signals")
    guest.locator('#signal-options button[data-key="hold"][data-lane="1"]').click()
    expect(host.locator("#messages")).to_contain_text("이 줄을 유지해 주세요",timeout=15000)
    host.click("#open-signals")
    host.locator('#emoji-actions button[data-emoji="smile"]').click()
    expect(guest.locator("#reactions")).to_contain_text("😊",timeout=15000)
    host.keyboard.press("Escape")
    host.locator("#hand button").first.click()
    host.locator("#lanes button").first.click()
    expect(guest.locator("#last-event")).to_contain_text("일반 배치")
    host.click("#end-turn")
    expect(guest.locator("#hand button").first).to_be_enabled()
    host.on("dialog",lambda dialog:dialog.accept())
    host.click("#open-tools")
    host.click("#close-room")
    expect(guest.locator("#entry")).to_be_visible()
    assert not errors,errors
    browser.close()

print("Linkline online browser flow passed against the isolated backend")
