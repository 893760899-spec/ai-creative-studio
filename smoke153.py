import subprocess, pathlib, time
from playwright.sync_api import sync_playwright, expect
from tempfile import TemporaryDirectory
from socket import socket
import sys, json, sqlite3, os
upgrade="--upgrade" in sys.argv
with sync_playwright() as pw, TemporaryDirectory(dir='..',ignore_cleanup_errors=True) as tmp:
 profile=pathlib.Path(tmp).resolve()
 for turn in range(2):
  with socket() as channel:
   channel.bind(('127.0.0.1',0))
   port=channel.getsockname()[1]
  exe = ('release152' if upgrade and not turn else 'release153')+'/win-unpacked/AICreativeStudio.exe'
  si=subprocess.STARTUPINFO()
  si.dwFlags|=subprocess.STARTF_USESHOWWINDOW
  si.wShowWindow=0
  proc=subprocess.Popen([exe,'--disable-gpu','--disable-backgrounding-occluded-windows','--user-data-dir='+str(profile),'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+str(port)],startupinfo=si,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  try:
   for attempt in range(100):
    time.sleep(.4)
    try:
     b=pw.chromium.connect_over_cdp(f'http://127.0.0.1:{port}',timeout=1200)
     break
    except Exception:pass
   else:raise Exception(('startup failed',proc.poll()))
   page=b.contexts[0].pages[0]
   page.set_default_timeout(15000)
   errors=[]
   page.on('pageerror',lambda e:errors.append(str(e)))
   def scale(selector,dx,dy):
    el=page.locator(selector)
    start=el.locator('.picture').bounding_box()
    handle=el.locator('.corner.se').bounding_box()
    x=handle['x']+handle['width']/2
    y=handle['y']+handle['height']/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+dx,y+dy,steps=9)
    page.mouse.up()
    after=el.locator('.picture').bounding_box()
    assert (after['width']-start['width'])*dx>0,(start,after)
    assert abs(start['width']/start['height']-after['width']/after['height'])<.03
   def click(act):page.locator('[data-act="'+act+'"]').first.click()
   page.wait_for_selector('#connection .dot')
   assert '未配置' in page.locator('#connection').inner_text()
   if turn or not upgrade:
    assert len(page.locator(".bar .uploadMode").inner_text())>0
    if turn and upgrade:
     backup=profile/'backup-before-1.5.3.json'
     assert backup.is_file()
     data=json.loads(backup.read_text(encoding="utf8"))
     assert len(data["assets"])==1 and len(data["ui"]["projects"])>=3
     assert 'config' not in data and 'cos' not in data and 'url' not in data["assets"][0]
     assert page.locator('.bar .uploadMode').inner_text()=='允许临时站点'
     print('PASS old project, backup before migration, project upload choice preserved')
    if turn:
     click('uploadPolicy'); page.click('[data-act="setPolicy"][data-id="blocked"]')
     expect(page.locator(".bar .uploadMode")).to_contain_text("禁止上传",timeout=20000)
     assert page.locator('.node').count()==2
     click('more');click('about')
     assert '1.5.3' in page.locator('#modal').inner_text()
     click('close')
   if not turn:
    click('settings')
    assert page.locator('input[type=password]').count()==2
    assert page.locator('#videoKey').input_value()==page.locator('#imageKey').input_value()==''
    assert 'api.example.com/v1' in page.locator('dialog').inner_text()
    page.click('[data-act=settingsPage][data-id=uploads]')
    assert page.locator('[data-provider]').count()==4
    click('close')
    click('more');click('about')
    assert page.locator('[data-act=uninstall]').inner_text()=='卸载工作台'
    click('close')
    click('formats');page.click('#fly [data-id=auto]')
    expect(page.locator("#ratioHint")).to_contain_text("16:9",timeout=20000)
    page.click('.time-toggle')
    page.wait_for_selector('#duration:popover-open')
    page.click('#duration [data-time="20"]')
    for _ in range(3): page.click('#duration [data-step="1"]')
    assert page.locator('#duration output').inner_text()=='23 秒'
    if os.environ.get('QA_PREVIEWS'): page.locator('#duration').screenshot(path='../v153/duration-test.png')
    page.locator('#duration input').press('End')
    assert page.locator('#duration output').inner_text()=='30 秒'
    page.locator('#duration input').press('Home')
    assert page.locator('#duration output').inner_text()=='4 秒'
    page.keyboard.press('Escape')
    click('new')
    page.locator('.line.active [data-act="rename"]').click()
    page.fill('#name','测试项目')
    click('renameOk')
    page.fill('#search','测试项目')
    expect(page.locator('.line')).to_have_count(1)
    assert page.locator('body.night').count()==0
    def rail():
     return page.locator('.switch input').evaluate('el=>getComputedStyle(el).backgroundColor')
    for i in range(2):
     start=rail()
     page.click('.switch')
     assert start!=rail()
     assert "静音" in page.locator('.switch').inner_text()
     page.click('.switch')
     assert start==rail()
     click('more');click('theme')
    page.click('.switch')
    page.click('.choice[data-id=type]');page.click('#fly [data-id="type|1"]')
    click('quantity');page.click('#fly [data-id="|3"]')
    assert '4 张' in page.locator('[data-act=quantity]').inner_text()
    click('formats');page.click('#fly [data-id="3:4"]')
    page.evaluate('''async()=>{const d=new DataTransfer(),c=document.createElement("canvas");c.width=300;c.height=720;const b=await new Promise(r=>c.toBlob(r)); d.items.add(new File([b],"test.png",{type:"image/png"}));document.body.dispatchEvent(new DragEvent("drop",{dataTransfer:d,bubbles:true,cancelable:true}))}''')
    page.wait_for_selector('.composer .thumb')
    click('remove');page.fill('textarea[data-field=prompt]','@test');click('mention')
    assert page.locator('.composer .thumb').count()==1
    assert '@test ' in page.locator('textarea[data-field=prompt]').input_value()
    click('pin');page.fill('textarea[data-field=prompt]','测试收藏');click('star')
    click('library')
    assert page.locator('.tile').count()==1
    assert page.evaluate('''document.querySelector(".tile img").getBoundingClientRect().bottom<=document.querySelector(".tile p").getBoundingClientRect().top''')
    click('close')
    click('library');click('renameFile');page.fill('#newLabel','主图');click('saveLabel')
    assert page.locator('.tile p').inner_text()=='主图'
    click('trashFile');click('trashGo')
    page.click('[data-act=libtab][data-id=trash]');click('recover')
    page.click('[data-act=libtab][data-id=image]')
    assert page.locator('.tile').count()==1
    click('close')
    click('library')
    page.evaluate('''async()=>{const d=new DataTransfer(),c=document.createElement("canvas");c.width=300;c.height=720;const b=await new Promise(r=>c.toBlob(r)); d.items.add(new File([b],"remove.png",{type:"image/png"}));document.body.dispatchEvent(new DragEvent("drop",{dataTransfer:d,bubbles:true,cancelable:true}))}''')
    expect(page.locator(".tile")).to_have_count(2,timeout=20000)
    page.fill('#fileSearch','remove')
    page.locator('.tile:visible [data-act=trashFile]').click();click('trashGo')
    page.click('[data-act=libtab][data-id=trash]');click('purge');click('destroy')
    page.wait_for_selector(".libbar");expect(page.locator(".tile")).to_have_count(0,timeout=20000)
    click('close')
    click('canvas')
    assert '第一张参考图' in page.inner_text('.boardIntro')
    click('shot')
    page.click('.panelFlip')
    assert page.locator('.compactPanel').count()==1
    page.click('.panelFlip')
    page.click('.jack.right')
    page.click('.nodePop button:first-of-type')
    assert page.locator('.node').count()==2
    assert page.locator('[data-edge]').count()==1
    if not upgrade:
     expect(page.locator('.manual .snip')).to_be_hidden()
     assert page.locator('.manual .wireInk').evaluate("el=>getComputedStyle(el).strokeDasharray==='none'")
     mid=page.locator('.manual .wireHit').evaluate("el=>{let p=el.getPointAtLength(el.getTotalLength()/2).matrixTransform(el.getScreenCTM());return [p.x,p.y]}")
     page.mouse.move(*mid)
     expect(page.locator('.manual .snip')).to_be_visible()
     page.click('.manual .snip')
     expect(page.locator('[data-edge]')).to_have_count(0)
     expect(page.locator('.node')).to_have_count(2)
     print('PASS direct remove only manual wire')
    page.click('.node.selected .nodeTop .tag')
    page.keyboard.press('Backspace')
    page.click('.pmConfirm .purple')
    expect(page.locator('.node')).to_have_count(1)
    print('PASS port menu, link, fold and keyboard deletion')
    page.click('.nodeTop .tag')
    page.fill('textarea[data-field=prompt]','分镜一');click('formats');page.click('#fly [data-id=auto]')
    page.click('.time-toggle')
    page.click('#duration [data-time="15"]')
    page.keyboard.press('Escape')
    click('shot');page.fill('textarea[data-field=prompt]','分镜二')
    assert page.locator('.time-toggle span').inner_text()=='5 秒'
    if not upgrade:
     expect(page.locator('.shotDeck:visible')).to_have_count(0)
     page.click('.node.selected .picture')
     expect(page.locator('.shotDeck:visible')).to_have_count(1)
     page.dblclick('.node.selected .shotName')
     page.fill('.shotRename','镜头 <二> & 远景')
     page.keyboard.press('Enter')
     expect(page.locator('.inspectHead h3')).to_have_text('镜头 <二> & 远景')
     page.keyboard.press('F2')
     page.fill('.shotRename','撤销编辑')
     page.keyboard.press('Escape')
     expect(page.locator('.inspectHead h3')).to_have_text('镜头 <二> & 远景')
     page.locator('.plane').click(position={'x':14,'y':14})
     expect(page.locator('.shotDeck:visible')).to_have_count(0)
     page.locator('.deckNode').last.locator('.shotName').click()
     expect(page.locator('.shotDeck:visible')).to_have_count(1)
     page.locator('.node.selected textarea').fill('镜头手写 @主')
     click('mention')
     assert page.evaluate('document.activeElement.matches(".node.selected textarea")')
     assert '@主图 ' in page.locator('.inspector textarea').input_value()
     page.locator('.inspector .thumb [data-act=remove]').click()
     if page.locator('dialog[open]').count():click('detach')
     page.locator('.node.selected textarea').fill('分镜二')
     assert page.locator('.inspector textarea').input_value()=='分镜二'
     for row in page.locator('.assetNode [data-act=drop]').all():
      row.click()
      if page.locator('dialog[open]').count():click('detach')
    if not upgrade:
     click('fit')
     scale('.node.selected',40,24)
     page.click('.node.selected .nodeTop [data-act=foldDeck]')
     assert not page.locator('.node.selected .shotDeck').is_visible()
     page.click('.panelFlip')
     assert not page.locator('.inspector').is_visible()
     assert page.locator('.panelFlip').is_visible()
     resized=page.evaluate("selected().mediaWidth")
    click('plus')
    time.sleep(.6)
   else:
    assert page.locator('.node').count()==2
    if not upgrade:
     assert page.evaluate("selected().mediaWidth")==resized
     expect(page.locator('.node.selected .shotName')).to_have_text('镜头 <二> & 远景')
     assert not page.locator('.node.selected .shotDeck').is_visible()
     assert not page.locator('.inspector').is_visible()
     page.click('.panelFlip')
     expect(page.locator('.inspector')).to_be_visible()
     click('fit')
     page.click('.node.selected .nodeTop [data-act=foldDeck]')
     expect(page.locator('.node.selected .shotDeck')).to_be_visible()
     print('PASS resize and both collapse settings survive restart')
    assert page.locator('textarea[data-field=prompt]').input_value()=='分镜二'
    click('fit')
    page.locator('.node').first.locator('.nodeTop .tag').click()
    assert page.locator('textarea[data-field=prompt]').input_value()=='分镜一';assert '自适应' in page.locator('.formatBtn').inner_text()
    assert page.locator('.time-toggle span').inner_text()=='15 秒'
    page.locator('.node.selected .picture').click(button='right');click('libRef');page.locator('.tile .picture').first.dblclick()
    click('fit')
    scale('.assetNode',-33,-33)
    print('PASS reference image mouse resize')
    page.locator('.deckNode').first.locator('.nodeTop .tag').click()
    click('pin')
    click('mentions');click('mention')
    page.locator('.assetNode [data-act=drop]').first.click()
    assert '已锁定' in page.locator('#modal').inner_text()
    click('close')
    assert page.locator('.node').count()==3
    page.locator('.assetNode [data-act=drop]').first.click()
    click('detach')
    expect(page.locator(".node")).to_have_count(2,timeout=20000)
    assert '@' not in page.locator('textarea[data-field=prompt]').input_value()
    assert page.locator('.inspector .thumb').count()==0
    click('library')
    assert page.locator('.tile').count()==1
    click('close')
    click('chat')
    assert page.locator('.line.active .clip').inner_text()=='测试项目'
    assert page.locator('.thumb .locked').count()==1
    assert page.locator('textarea[data-field=prompt]').input_value()=='测试收藏'
    click('favorites')
    assert page.locator('.fav').count()==1
    click('close')
    page.click('.choice[data-id=type]');page.click('#fly [data-id="type|0"]')
    assert not page.locator('.switch input').is_checked()
    page.on('dialog',lambda d:d.accept())
    page.locator('.line.active [data-act="delete"]').click()
    page.click('.pmConfirm .purple')
    expect(page.locator('.line')).to_have_count(1)
    assert page.locator('.switch input').is_checked()
   assert not errors, errors
   print('packaged check',exe,turn,'PASS',flush=True)
   page.close();b.close()
   try:proc.wait(timeout=12)
   except subprocess.TimeoutExpired:print('delayed process exit');proc.terminate();proc.wait()
  finally:
   if proc.poll() is None:proc.terminate()
 if upgrade:
  with sqlite3.connect(profile/'studio.db') as c:
   old=json.loads((profile/'backup-before-1.5.3.json').read_text(encoding='utf8'))
   a=old['assets'][0]
   assert (profile/"media"/(a['id']+'.'+a['ext'])).is_file()
   before=json.loads(c.execute("SELECT data FROM store WHERE name='ui'").fetchone()[0])
   assert before['reviewVersion']=='1.5.3'
   assert any(p.get('uploadPolicy')=='blocked' for p in before['projects'])
   for key in ['ui','assets','tasks']:
    c.execute("INSERT OR REPLACE INTO store VALUES(?,?)",(key,json.dumps(old[key])))
   c.commit()
   assert json.loads(c.execute("SELECT data FROM store WHERE name='ui'").fetchone()[0])==old['ui']
   assert json.loads(c.execute("SELECT data FROM store WHERE name='assets'").fetchone()[0])==old['assets']
  print('PASS isolated rollback to archived project and original media')






