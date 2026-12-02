"""Run independent Chromium sessions against an isolated GoTrue/PostgREST/Realtime stack."""
from argparse import ArgumentParser
from collections import Counter
import json
import os
from subprocess import check_output
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def loopback(value):
    url = urlsplit(value)
    if url.scheme != 'http' or url.hostname != '127.0.0.1':
        raise ValueError('Use http://127.0.0.1 for both services')
    return value.rstrip('/')


parser = ArgumentParser(description=__doc__)
parser.add_argument('site', type=loopback)
parser.add_argument('supabase', type=loopback)
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--cdn-via-curl', action='store_true')
parser.add_argument('--preview', action='store_true')
args = parser.parse_args()
expect.set_options(timeout=15000)
public_key = os.environ['ARCADE_TEST_SUPABASE_ANON_KEY']
config = json.dumps({'supabaseUrl':args.supabase,'publishableKey':public_key,'lifelinePreview':args.preview})
requests = Counter()
broadcasts = Counter()
errors = []
cache = {}


def classify(request):
    if request.method == 'OPTIONS' or not request.url.startswith(args.supabase + '/'):
        return
    path = urlsplit(request.url).path
    if path.endswith('/arcade_command'):
        path += '/' + request.post_data_json['p_action']
    requests[path] += 1


def count_broadcast(data):
    if isinstance(data, bytes):
        data = data.decode('utf-8',errors='ignore')
    if 'arcade-lifeline-intent:' in data and 'candidate' in data:
        broadcasts['candidate'] += 1
    if 'arcade-reaction:' in data and 'emoji' in data:
        broadcasts['emoji'] += 1


def request(page, path, payload):
    # Calls keep bearer tokens inside the selected browser session.
    return page.evaluate('''async ({api,key,path,payload}) => {
      const session = JSON.parse(localStorage.getItem('my-arcade-auth-v1'));
      const response = await fetch(api+path, {method:'POST',headers:{apikey:key,authorization:'Bearer '+session.access_token,
        'content-type':'application/json'},body:JSON.stringify(payload)});
      return {status:response.status, data:await response.text().then(t => t ? JSON.parse(t) : null)};
    }''',{'api':args.supabase,'key':public_key,'path':path,'payload':payload})


def probe_topic(page, room, match, send=False):
    return page.evaluate('''async ({api,key,root,room,match,send}) => {
      const {createClient} = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.94.0/+esm');
      const source = await import(root+'/shared/supabase.js');
      const original = await source.getSupabase();
      if (!(await original.auth.getSession()).data.session) {
        const result = await original.auth.signInAnonymously();
        if (result.error) throw result.error;
      }
      const {data:{session}} = await original.auth.getSession();
      const client = createClient(api,key,{accessToken:async () => session.access_token});
      await client.realtime.setAuth(session.access_token);
      const channel = client.channel(`arcade-lifeline-intent:${room}:${match}`,{config:{private:true,broadcast:{ack:true}}});
      const status = await new Promise(resolve => channel.subscribe(resolve,3000));
      const publish = status==='SUBSCRIBED' && send ? await channel.send({type:'broadcast',event:'candidate',
        payload:{roomId:room,matchId:match,playerId:session.user.id,turn:1,version:0,lane:0}}) : null;
      await client.removeChannel(channel);
      client.realtime.disconnect();
      return {status,publish};
    }''',{'api':args.supabase,'key':public_key,'root':args.site,'room':room,'match':match,'send':send})


def hand(page, size):
    cards = page.locator('#hand [data-card]')
    expect(cards).to_have_count(size)
    return cards.evaluate_all('(nodes) => nodes.map(node => Number(node.dataset.card))')


def center(locator):
    box = locator.bounding_box()
    return box['x']+box['width']/2, box['y']+box['height']/2


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=args.chromium,args=['--no-sandbox'])

    def player(mobile=False):
        context = browser.new_context(viewport={'width':390,'height':844} if mobile else {'width':1440,'height':900},
            is_mobile=mobile,has_touch=mobile)
        context.route('https://*.supabase.co/**',lambda route: route.abort())
        context.route_web_socket('wss://*.supabase.co/**',lambda socket: socket.close())
        if args.cdn_via_curl:
            def cdn(route):
                url = route.request.url
                if url not in cache:
                    cache[url] = check_output(['curl','-fsS','--max-time','20',url])
                route.fulfill(content_type='text/javascript',body=cache[url])
            context.route('https://cdn.jsdelivr.net/**',cdn)
        context.route(args.site+'/shared/config.js',lambda route: route.fulfill(content_type='text/javascript',
            body=f'export const config={config}; export const onlineConfigured=true;'))
        page = context.new_page()
        page.set_default_timeout(18000)
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.on('request',classify)
        page.on('websocket',lambda socket: socket.on('framereceived',count_broadcast))
        return page

    host, guest = player(), player(mobile=True)
    lobby = args.site+'/lobby.html?game=lifeline&mode=online'
    host.goto(lobby)
    host.locator('#nickname').fill('온라인 방장')
    host.locator('#create-options [data-bots]').select_option('1')
    host.locator('#create').click()
    expect(host.locator('#room-state')).to_have_text('실시간 연결됨')
    code = host.locator('.room-code').inner_text()
    room = request(host,'/rest/v1/rpc/arcade_snapshot',{'p_code':code,'p_match':False})['data']
    guest.goto(host.url)
    guest.locator('#nickname').fill('온라인 참가자')
    guest.locator('#join-form button[type=submit]').click()
    expect(host.locator('#room .members li')).to_have_count(3)
    # A room option update clears readiness and is propagated through real postgres_changes.
    host.locator('#room-settings summary').first.click()
    host.locator('#room-settings [data-rule="reverseGap"]').fill('5')
    host.get_by_role('button',name='설정 저장').click()
    expect(guest.locator('#room [data-room-rules]')).to_contain_text('5 이하')
    guest.locator('#ready').click()
    host.locator('#ready').click()
    host.locator('#start').click()
    expect(guest.locator('#connection-status')).to_have_text('온라인 연결됨')
    expect(host.locator('#connection-status')).to_have_text('온라인 연결됨')
    host_cards, guest_cards = hand(host,4), hand(guest,4)
    assert set(host_cards).isdisjoint(guest_cards)
    snapshot = request(host,'/rest/v1/rpc/arcade_snapshot',{'p_code':code,'p_match':True})['data']
    match = snapshot['match']
    assert set(match['hand'])==set(host_cards) and not {'hands','deck','leases'}.intersection(match)
    assert guest.locator('#end-turn').is_disabled()

    if args.preview:
        direct = probe_topic(host,room['id'],match['id'],send=True)
        assert direct['status']=='SUBSCRIBED' and direct['publish']!='ok', direct
        outsider = player()
        outsider.goto(lobby)
        assert probe_topic(outsider,room['id'],match['id'])['status']!='SUBSCRIBED'
        outsider.context.close()
        base = {'roomId':room['id'],'matchId':match['id'],'turn':1,'version':match['version'],'lane':0}
        path = '/functions/v1/lifeline-intent'
        assert request(host,path,{**base,'card':host_cards[0]})['status']==400
        assert request(guest,path,base)['status']==403
        x,y = center(host.locator('#hand [data-card]').first)
        tx,ty = center(host.locator('.ll-lane[data-lane="0"] .ll-top'))
        host.mouse.move(x,y)
        host.mouse.down()
        host.mouse.move(tx,ty,steps=7)
        expect(guest.locator('.ll-lane[data-lane="0"] .ll-intent')).to_be_visible()
        expect(guest.locator('.ll-intent:visible')).to_have_attribute('data-owner','0')
        host.mouse.move(tx+2,ty+2,steps=3)
        expect(guest.locator('.ll-intent:visible')).to_have_count(1)
        host.mouse.up()
        expect(guest.locator('.ll-intent:visible')).to_have_count(0)
    else:
        host.locator('#hand [data-card]').first.click()
        host.locator('.ll-lane[data-lane="0"]').click()
    expect(guest.locator('#last-event')).to_contain_text('일반 배치')
    old = {'game':'lifeline','matchId':match['id'],'version':match['version'],'card':host_cards[0],'lane':0}
    assert request(host,'/rest/v1/rpc/arcade_command',{'p_action':'place','p_code':code,'p_payload':old})['status']==409
    host.locator('#end-turn').click()
    expect(guest.locator('#your-turn')).to_be_visible()
    assert hand(guest,4)==guest_cards
    assert len(set(hand(host,4))-set(host_cards))==1
    guest.reload()
    expect(guest.locator('#connection-status')).to_have_text('온라인 연결됨')
    assert hand(guest,4)==guest_cards
    expect(guest.locator('.ll-submission')).to_have_count(0)
    guest.set_viewport_size({'width':844,'height':390})
    guest.wait_for_function('document.documentElement.dataset.layout === "landscape"')
    assert hand(guest,4)==guest_cards
    guest.locator('#open-signals').click()
    guest.locator('[data-key="hold"][data-lane="0"]').click()
    expect(host.locator('#messages')).to_contain_text('온라인 참가자')
    guest.locator('#open-signals').click()
    guest.locator('#emoji-actions [data-emoji="smile"]').click()
    expect(host.locator('#reactions')).to_contain_text('😊')
    guest.keyboard.press('Escape')
    guest.locator('#hand [data-card]').first.click()
    guest.locator('.ll-lane[data-lane="2"]').click()
    guest.locator('#end-turn').click()
    expect(host.locator('#turn-title')).to_contain_text('4턴')
    expect(host.locator('#history')).to_contain_text('NPC 1')
    host.locator('#hint').click()
    host.locator('.ll-lane[data-kind]').first.click()
    expect(host.locator('#end-turn')).to_be_enabled()
    host.locator('#end-turn').click()
    expect(guest.locator('#your-turn')).to_be_visible()
    guest.locator('#open-tools').click()
    guest.locator('#leave-match').click()
    expect(guest.locator('#room')).to_be_visible()
    expect(host.get_by_text('NPC 대체 중 · 4장')).to_be_visible()
    guest.get_by_role('link',name='게임 입장').click()
    expect(guest.locator('#connection-status')).to_have_text('온라인 연결됨')
    hand(guest,4)
    host.on('dialog',lambda dialog: dialog.accept())
    host.locator('#open-tools').click()
    host.locator('#close-room').click()
    expect(guest.locator('#error')).to_contain_text('폐쇄')

    host.goto(lobby)
    legacy = request(host,'/rest/v1/rpc/arcade_command',{'p_action':'create','p_code':None,
        'p_payload':{'game':'6nimmt'}})['data']
    assert legacy['game']=='6nimmt'
    assert request(host,'/rest/v1/rpc/arcade_command',{'p_action':'join','p_code':legacy['code'],
        'p_payload':{'game':'lifeline'}})['status']!=200
    assert request(host,'/rest/v1/rpc/arcade_command',{'p_action':'close','p_code':legacy['code'],
        'p_payload':{'game':'6nimmt','confirmation':legacy['code']}})['status']==200
    result_room = request(host,'/rest/v1/rpc/arcade_command',{'p_action':'create','p_code':None,
        'p_payload':{'game':'lifeline','humans':1,'rules':{'first':1,'last':1,'handSizes':[1,1,1,1,1],
           'lines':9,'rises':4,'falls':4,'anchors':[0,0,0,0,0,2,2,2,2]}}})['data']
    result_code = result_room['code']
    def result_action(action,payload):
        return request(host,'/rest/v1/rpc/arcade_command',{'p_action':action,'p_code':result_code,'p_payload':{'game':'lifeline',**payload}})
    assert result_action('ready',{'ready':True})['status']==200
    assert result_action('start',{})['status']==200
    host.goto(args.site+f'/games/lifeline/?game=lifeline&mode=online&code={result_code}')
    expect(host.locator('#connection-status')).to_have_text('온라인 연결됨')
    expect(host.locator('#lanes .ll-lane')).to_have_count(9)
    final = request(host,'/rest/v1/rpc/arcade_snapshot',{'p_code':result_code,'p_match':True})['data']['match']
    payload = {'p_action':'place','p_code':result_code,'p_payload':{'game':'lifeline','matchId':final['id'],'version':final['version'],'card':1,'lane':0}}
    statuses = host.evaluate('''async ({api,key,payload}) => {
      const {access_token} = JSON.parse(localStorage.getItem('my-arcade-auth-v1'));
      const headers = {apikey:key,authorization:'Bearer '+access_token,'content-type':'application/json'};
      const send = () => fetch(api+'/rest/v1/rpc/arcade_command',{method:'POST',headers,body:JSON.stringify(payload)});
      return (await Promise.all([send(),send()])).map(response => response.status);
    }''',{'api':args.supabase,'key':public_key,'payload':payload})
    assert sorted(statuses)==[200,409],statuses
    expect(host.locator('#result')).to_be_visible()
    host.locator('#rematch').click()
    expect(host.locator('#ready')).to_be_visible()
    assert result_action('close',{'confirmation':result_code})['status']==200

    # The smaller held card blocks the next mandatory placement on a single falling lane.
    rules = {'first':1,'last':6,'handSizes':[2,2,1,1,1],'lines':1,'rises':0,'falls':1,'relay':False,
        'anchors':[7],'min':2,'max':2,'reverse':False,'cardCounting':True}
    blocked = request(host,'/rest/v1/rpc/arcade_command',{'p_action':'create','p_code':None,
        'p_payload':{'game':'lifeline','humans':2,'listed':False,'rules':rules}})['data']
    result_code = blocked['code']
    try:
        def blocked_action(page,action,payload=None):
            return request(page,'/rest/v1/rpc/arcade_command',{'p_action':action,'p_code':result_code,
                'p_payload':{'game':'lifeline',**(payload or {})}})

        assert blocked_action(guest,'join')['status']==200
        assert blocked_action(guest,'ready',{'ready':True})['status']==200
        assert result_action('ready',{'ready':True})['status']==200
        assert result_action('start',{})['status']==200

        def blocked_view(page):
            return request(page,'/rest/v1/rpc/arcade_snapshot',{'p_code':result_code,'p_match':True})['data']['match']

        before_host,before_guest = blocked_view(host),blocked_view(guest)
        assert before_host['settings']['cardCounting'] is True
        for before in (before_host,before_guest):
            assert not {'finalHands','signalStats','deck','hands'}.intersection(before)
        table = args.site+f'/games/lifeline/?game=lifeline&mode=online&code={result_code}'
        host.goto(table)
        guest.goto(table)
        expect(host.locator('#connection-status')).to_have_text('온라인 연결됨')
        expect(guest.locator('#connection-status')).to_have_text('온라인 연결됨')
        card = min(before_host['hand'])
        host.locator(f'#hand [data-card="{card}"]').click()
        host.locator('.ll-lane[data-lane="0"]').click()
        for page in (host,guest):
            expect(page.locator('#result-title')).to_have_text('생존 실패')
            expect(page.locator('#arena')).to_be_visible()
            expect(page.locator('#card-counting summary')).to_contain_text('1/6장')
            expect(page.locator('#final-hands .ll-face')).to_have_count(3)
        after_host,after_guest = blocked_view(host),blocked_view(guest)
        assert after_host['finalHands']==after_guest['finalHands']==[[max(before_host['hand'])],sorted(before_guest['hand'])]
        assert after_host['signalStats']==after_guest['signalStats']
        assert after_host['remaining']==after_guest['remaining']==2
        assert 'deck' not in after_host and 'deck' not in after_guest
        guest.reload()
        expect(guest.locator('#result-title')).to_have_text('생존 실패')
        expect(guest.locator('#final-hands .ll-face')).to_have_count(3)
    finally:
        result_action('close',{'confirmation':result_code})
    assert not errors,errors
    browser.close()

print(json.dumps({'browser_requests':requests,'browser_broadcasts_received':broadcasts},ensure_ascii=False,indent=2))
