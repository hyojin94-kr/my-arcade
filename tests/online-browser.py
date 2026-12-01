"""Play two online seats against a disposable local Supabase stack."""
from argparse import ArgumentParser
import json
import os
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def loopback(value):
    url = urlsplit(value)
    if url.scheme != "http" or url.hostname != "127.0.0.1":
        raise ValueError("Use an http://127.0.0.1 URL for this test")
    return value.rstrip("/")


parser = ArgumentParser(description=__doc__)
parser.add_argument("site", type=loopback)
parser.add_argument("supabase", type=loopback)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--cdn-via-curl", action="store_true", help="Use the shell proxy and CA for CDN modules")
args = parser.parse_args()
local_config = json.dumps({
    "supabaseUrl": args.supabase,
    "publishableKey": os.environ["ARCADE_TEST_SUPABASE_ANON_KEY"],
})

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium)
    errors = []

    def player():
        context = browser.new_context(reduced_motion="reduce")
        context.route("https://*.supabase.co/**", lambda route: route.abort())
        context.route_web_socket("wss://*.supabase.co/**", lambda socket: socket.close())
        if args.cdn_via_curl:
            context.route("https://cdn.jsdelivr.net/**", lambda route: route.fulfill(
                content_type="text/javascript",
                body=subprocess.check_output(["curl", "-fsS", "--max-time", "15", route.request.url]),
            ))
        context.route(args.site + "/shared/config.js", lambda route: route.fulfill(
            content_type="text/javascript",
            body=f"export const config = {local_config}; export const onlineConfigured = true;",
        ))
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        return page

    host, guest = player(), player()
    host.goto(args.site + "/lobby.html?game=6nimmt&mode=online")
    expect(host.locator("#entry")).to_be_visible(timeout=15000)
    host.fill("#nickname", "온라인 검증 방장")
    host.select_option("#room-preset", "chaos")
    host.click("#create")
    expect(host.locator("#room")).to_be_visible(timeout=15000)
    expect(host.locator("#room-state")).to_have_text("실시간 연결됨", timeout=15000)
    host.select_option("#npc-count", "0")
    host.locator("#room-settings button[type=submit]").click()
    expect(host.locator("#room .members li")).to_have_count(1)

    guest.goto(host.url)
    guest.fill("#nickname", "온라인 검증 손님")
    guest.locator("#join-form button").click()
    expect(guest.locator("#room-state")).to_have_text("실시간 연결됨", timeout=15000)
    expect(host.locator("#room .members li")).to_have_count(2)
    guest.click("#ready")
    host.click("#ready")
    expect(host.locator("#start")).to_be_enabled()
    host.click("#start")

    def hand(page):
        cards = page.locator('[data-action="select"]')
        expect(cards).to_have_count(10, timeout=15000)
        return cards.evaluate_all("(nodes) => nodes.map(node => node.dataset.card)")

    host_hand = hand(host)
    guest_hand = hand(guest)
    assert set(host_hand).isdisjoint(guest_hand)
    guest.reload()
    assert hand(guest) == guest_hand
    expect(guest.locator("#connection")).to_have_text("온라인 · 실시간 연결됨", timeout=15000)
    expect(host.locator("#reaction-panel")).to_be_visible()
    host.click("#reaction-toggle")
    host.locator('#reaction-buttons [data-emoji="smile"]').click()
    expect(guest.locator('.seat-reaction[data-emoji="smile"]')).to_be_visible()

    for page in (host, guest):
        page.locator('[data-action="select"]').first.click()
        page.click("#confirm-pick")
    expect(host.locator("#phase-status")).not_to_have_text("카드 선택", timeout=10000)
    expect(guest.locator("#phase-status")).not_to_have_text("카드 선택", timeout=10000)

    host.on("dialog", lambda dialog: dialog.accept())
    host.click("#open-tools")
    host.click("#close-room")
    expect(guest.locator("#error")).to_have_text("이 방이 폐쇄되어 대기실로 돌아왔습니다.", timeout=15000)
    assert not errors, errors
    browser.close()

print("Passed online browser flow against the provided local Supabase-compatible endpoint")
