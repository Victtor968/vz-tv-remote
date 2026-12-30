const { runBrowserTests } = require('./browser-runtime.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const source = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'vz-tv-remote.js');
const tests = [];
const register = (name, fn) => tests.push({ name, fn });
const action = (page, name) => page.locator('vz-tv-remote-v2').locator('button[data-action="' + name + '"]').first();
const calls = page => page.evaluate(() => window.calls);
const click = (p, name) => action(p, name).click();
const setup = async (browser) => {
  const context = await browser.newContext({offline: true, serviceWorkers: 'block', viewport:{width:480,height:950}});
  await context.route('**/*', route => route.abort());
  const page = await context.newPage();
  await page.setContent('<style>body{margin:0}ha-icon{width:24px;height:24px}</style>');
  await page.addScriptTag({path:source});
  await page.evaluate(() => {
    window.calls = [];
    window.deferred = [];
    window.behavior = 'resolve';
    window.makeHass = (state='on', sourceList=['Netflix','HDMI 1'], connected=true) => ({
      connected, states: {
        'media_player.audit_a':{state,attributes:{friendly_name:'Synthetic A',source:'HDMI 1',source_list:sourceList,volume_level:.4,is_volume_muted:false,sound_output:'external_arc',supported_features:65535}},
        'media_player.audit_b':{state:'on',attributes:{friendly_name:'Synthetic B',source_list:['Other'],volume_level:.2}}
      },
      callService(domain, service, data) {
        window.calls.push({domain,service,data});
        if(window.behavior === 'reject') return Promise.reject(new Error('Synthetic failure'));
        if(window.behavior === 'pending') return new Promise((resolve,reject) => window.deferred.push({resolve,reject}));
        return Promise.resolve();
      }
    });
    window.card = document.createElement('vz-tv-remote-v2');
    document.body.appendChild(window.card);
    card.setConfig({entity:'media_player.audit_a'});
    card.hass = makeHass();
  });
  return {context,page};
};

register('config rejects missing entity; both initialization orders work', async p=>{
  assert(await p.evaluate(()=>{
    let rejected=false; const c=document.createElement('vz-tv-remote-v2');
    try{c.setConfig({});}catch{rejected=true;}
    c.hass=makeHass(); c.setConfig({entity:'media_player.audit_a'});
    return rejected && c.shadowRoot.querySelector('[data-state]').textContent==='Online';
  }));
});
register('click navigation, keys, media and app send expected calls', async p=>{
  for(const a of ['key:UP','media:play','app:0','volume:down','power','channels']) await click(p,a);
  const c=await calls(p);
  assert.deepEqual(c.map(x=>[x.domain,x.service,x.data.button||x.data.command||x.data.source||null]),[
    ['webostv','button','UP'],['webostv','command','media.controls/play'],['media_player','select_source','Netflix'],
    ['media_player','volume_down',null],['media_player','turn_off',null],['webostv','button','LIST']
  ]);
  assert(c.every(x=>x.data.entity_id==='media_player.audit_a'));
});
register('power from off sends wake request', async p=>{
  await p.evaluate(()=>{card.hass=makeHass('off')}); await click(p,'power');
  assert.equal((await calls(p))[0].service,'turn_on');
});
register('dynamic source and sound selection target correct entity', async p=>{
  await click(p,'tab:sources'); await p.locator('vz-tv-remote-v2 button[data-value="HDMI 1"]').click();
  await click(p,'tab:remote');await click(p,'tab:sound');await p.locator('vz-tv-remote-v2 button[data-value="external_arc"]').click();
  assert.deepEqual((await calls(p)).map(x=>[x.service,x.data.source||x.data.sound_output]),[['select_source','HDMI 1'],['select_sound_output','external_arc']]);
});
register('apps and inputs are disjoint and keep the exact advertised source names', async p=>{
  const apps=['8 Ball Pool','Amazon Alexa','Apple TV','Apps','Browser Web','Netflix','Prime Video','Fotocamera','LG Channels'];
  const inputs=['Canali TV','HDMI 1','HDMI 2','HDMI 3','HDMI4 (ARC)','USB 1','AV','Console'];
  await p.evaluate(({apps,inputs})=>{
    card.setConfig({entity:'media_player.audit_a',input_sources:['Console','Not offered','Console']});
    card.hass=makeHass('on',[...apps,...inputs,'Netflix']);
  },{apps,inputs});
  const values=()=>p.locator('vz-tv-remote-v2 [data-options] button').evaluateAll(nodes=>nodes.map(b=>b.dataset.value));
  await click(p,'tab:apps');assert.deepEqual(await values(),apps);
  await p.locator('vz-tv-remote-v2 [data-options] button[data-value="Apple TV"]').click();
  await click(p,'tab:sources');assert.deepEqual(await values(),inputs);
  await p.locator('vz-tv-remote-v2 [data-options] button[data-value="Console"]').click();
  assert.deepEqual((await calls(p)).map(c=>[c.domain,c.service,c.data.entity_id,c.data.source]),[
    ['media_player','select_source','media_player.audit_a','Apple TV'],
    ['media_player','select_source','media_player.audit_a','Console']
  ]);
});
register('input classification follows advertised options and handles empty categories',async p=>{
  await p.evaluate(()=>{card.hass=makeHass('on',['Netflix','HDMI 1']);});
  await click(p,'tab:sources');
  await p.evaluate(()=>{card.hass=makeHass('on',['Netflix']);});
  const options=p.locator('vz-tv-remote-v2 [data-options]');
  assert((await options.textContent()).includes('Nessun ingresso'));
  assert.equal(await options.locator('button').count(),0);
  await p.evaluate(()=>{card.hass=makeHass('on',[]);});
  assert((await options.textContent()).includes('Accendi il televisore'));
  await p.evaluate(()=>{card.hass=makeHass('on',['HDMI 2','Live TV']);});
  assert.deepEqual(await options.locator('button').evaluateAll(nodes=>nodes.map(b=>b.dataset.value)),['HDMI 2','Live TV']);
  await click(p,'tab:apps');assert((await options.textContent()).includes('Nessuna app'));
  await p.evaluate(()=>{card.hass=makeHass('on',['New App','HDMI 2']);});
  assert.deepEqual(await options.locator('button').evaluateAll(nodes=>nodes.map(b=>b.dataset.value)),['New App']);
  assert.equal((await calls(p)).length,0);
});
register('input classification rejects invalid configuration and preserves app mapping',async p=>{
  const rejected=await p.evaluate(()=>{
    let count=0;
    for (const input_sources of [null,'Console',[5],['']]) {
      try {card.setConfig({entity:'media_player.audit_a',input_sources});} catch {count++;}
    }
    card.setConfig({entity:'media_player.audit_a',app_sources:{Netflix:'Netflix TV'},input_sources:[]});
    card.hass=makeHass('on',['Netflix TV','TV','hdmi2']);
    return count;
  });
  assert.equal(rejected,4);
  await click(p,'tab:apps');
  assert.deepEqual(await p.locator('vz-tv-remote-v2 [data-options] button').evaluateAll(nodes=>nodes.map(b=>b.dataset.value)),['Netflix TV']);
  await click(p,'app:0');assert.equal((await calls(p))[0].data.source,'Netflix TV');
  await click(p,'tab:sources');
  assert.deepEqual(await p.locator('vz-tv-remote-v2 [data-options] button').evaluateAll(nodes=>nodes.map(b=>b.dataset.value)),['TV','hdmi2']);
});
register('keypad and keyboard activation work', async p=>{
  await click(p,'tab:keypad'); await action(p,'key:7').focus(); await p.keyboard.press('Enter');
  assert.equal((await calls(p))[0].data.button,'7');
});
register('hostile source label and error use text, not markup', async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',input_sources:['<b data-audit-canary>test</b>']});card.hass=makeHass('on',['<b data-audit-canary>test</b>']); window.behavior='reject'});
  await click(p,'tab:sources'); await p.locator('vz-tv-remote-v2 button[data-action="source"]').click();
  assert(await p.evaluate(()=>!card.shadowRoot.querySelector('[data-audit-canary]') && card.shadowRoot.querySelector('button[data-action="source"]').textContent.includes('<b') && card.shadowRoot.querySelector('.feedback').textContent==='Synthetic failure'));
});
register('identical source options maintain DOM and focus', async p=>{
  await click(p,'tab:sources'); await p.locator('vz-tv-remote-v2 button[data-action="source"]').first().focus();
  assert(await p.evaluate(()=>{const b=card.shadowRoot.activeElement; card.hass=makeHass(); return card.shadowRoot.activeElement===b;}));
});
register('native card mount and fallback with synthetic helpers', async p=>{
  await p.evaluate(()=>{window.loadCardHelpers=async()=>({createCardElement(cfg){const c=document.createElement('div');c.testConfig=cfg;return c;}})});
  await click(p,'tab:info'); await p.waitForFunction(()=>card.shadowRoot.querySelector('[data-native]')?.firstElementChild);
  assert(await p.evaluate(()=>{const c=card.shadowRoot.querySelector('[data-native]').firstElementChild;return c.testConfig.entity==='media_player.audit_a' && c.hass===card._hass}));
  await click(p,'tab:remote');await p.evaluate(()=>{delete window.loadCardHelpers});await click(p,'tab:info');
  assert(await p.evaluate(()=>card.shadowRoot.querySelector('[data-native]').textContent.includes('non disponibile')));
});
register('channel popup emits expected event when helper component exists',async p=>{
  await p.evaluate(()=>{customElements.define('card-channel-pad',class extends HTMLElement{}); document.addEventListener('ll-custom',e=>window.popup=e.detail)});
  await click(p,'channels');
  assert(await p.evaluate(()=>window.popup.browser_mod.service==='browser_mod.popup' && window.popup.browser_mod.data.content.entity==='media_player.audit_a' && calls.length===0));
});
register('no action from missing or unavailable entity', async p=>{
  await p.evaluate(()=>{card.hass=makeHass('unavailable')}); await click(p,'key:UP');
  await p.evaluate(()=>{card.hass={...makeHass(),states:{}}}); await click(p,'volume:up');
  const count=(await calls(p)).length;console.log('METRIC unavailable_or_missing_calls',count);assert.equal(count,0,'command count');
});
register('disconnected HA state should not be shown as online', async p=>{
  await p.evaluate(()=>{card.hass=makeHass('on',[],false)});
  assert.notEqual(await p.evaluate(()=>card.shadowRoot.querySelector('[data-state]').textContent),'Online');
});
register('invalid non-string target rejected at configuration boundary',async p=>{
  const rejected=await p.evaluate(()=>{try{card.setConfig({entity:['media_player.audit_a','media_player.audit_b']});return false;}catch{return true;}});
  assert.equal(rejected,true);
});
register('display identity follows configured entity',async p=>{
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_b'}));
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.identity strong').textContent)).includes('Synthetic B'));
});
register('favorite unavailable in offered sources does not send indiscriminate action',async p=>{
  await p.evaluate(()=>{card.hass=makeHass('on',['HDMI 1'])});await click(p,'app:0');
  assert.equal((await calls(p)).length,0);
});
register('normal long press sends menu once and suppresses short HOME',async p=>{
  await p.clock.install();const b=await action(p,'key:HOME').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1100);await p.mouse.up();
  assert.deepEqual((await calls(p)).map(x=>x.data.button),['MENU']);
});
register('volume hold stops on release',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);await p.mouse.up();
  const before=(await calls(p)).length;await p.clock.runFor(1000);
  assert(before>=3);assert.equal((await calls(p)).length,before);
});
register('volume hold stops on disconnect',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  await p.evaluate(()=>card.remove());const before=(await calls(p)).length;await p.clock.runFor(1000);await p.mouse.up();
  assert.equal((await calls(p)).length,before);
});
register('volume hold stops when window loses focus',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  await p.evaluate(()=>window.dispatchEvent(new Event('blur')));const before=(await calls(p)).length;await p.clock.runFor(1000);await p.mouse.up();
  const extra=(await calls(p)).length-before;console.log('METRIC after_blur',extra);assert.equal(extra,0,'command count after blur');
});
register('reconfiguration during hold cannot redirect held commands',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(800);
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_b'}));await p.clock.runFor(900);await p.mouse.up();
  const redirected=(await calls(p)).filter(x=>x.data.entity_id==='media_player.audit_b').length; console.log('METRIC redirected_to_B',redirected); assert.equal(redirected,0,'calls redirected to B');
});
register('slow service does not create unbounded concurrent hold requests',async p=>{
  await p.evaluate(()=>{window.behavior='pending'});await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(3500);await p.mouse.up();
  const count=(await calls(p)).length;assert(count<=2,'pending requests '+count);
});
register('newer failure remains visible after older success resolves',async p=>{
  await p.evaluate(()=>window.behavior='pending');await click(p,'key:UP');await click(p,'key:DOWN');
  await p.evaluate(()=>window.deferred[1].reject(new Error('Synthetic recent failure')));
  await p.evaluate(()=>window.deferred[0].resolve());
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'Synthetic recent failure');
});
register('stable HA updates do not replace identical volume icon nodes',async p=>{
  assert(await p.evaluate(()=>{const v=card.shadowRoot.querySelector('[data-volume-text]');const original=v.firstChild;card.hass=makeHass();return v.firstChild===original;}));
});
register('repeated resource load does not duplicate card picker registration',async p=>{
  const text=require('node:fs').readFileSync(source,'utf8');
  // A fresh function scope models an independently cache-busted module.
  await p.evaluate(text=>{new Function(text)()},text);
  assert.equal(await p.evaluate(()=>customCards.filter(x=>x.type==='vz-tv-remote-v2').length),1);
});
register('common narrow width fits without horizontal clipping',async p=>{
  await p.setViewportSize({width:320,height:800});
  assert(await p.evaluate(()=>{const r=card.shadowRoot.querySelector('main').getBoundingClientRect();return [...card.shadowRoot.querySelectorAll('button')].every(b=>{const x=b.getBoundingClientRect();return x.left>=r.left-1&&x.right<=r.right+1;});}));
});
register('preview interactions do not send appliance actions',async p=>{
  await p.evaluate(()=>card.preview=true);await click(p,'key:UP');
  assert.equal((await calls(p)).length,0);
});


register('invalid multi-target config cannot issue service to multiple TVs',async p=>{
  await p.evaluate(()=>{try{card.setConfig({entity:['media_player.audit_a','media_player.audit_b']});}catch{}});
  await click(p,'power');
  assert(!(await calls(p)).some(x=>Array.isArray(x.data.entity_id)));
});
register('two separate instances route their ordinary commands independently',async p=>{
  await p.evaluate(()=>{const c=document.createElement('vz-tv-remote-v2');document.body.appendChild(c);c.setConfig({entity:'media_player.audit_b'});c.hass=makeHass();});
  await p.locator('vz-tv-remote-v2').nth(0).locator('button[data-action="key:UP"]').click();
  await p.locator('vz-tv-remote-v2').nth(1).locator('button[data-action="key:UP"]').click();
  assert.deepEqual((await calls(p)).map(x=>x.data.entity_id),['media_player.audit_a','media_player.audit_b']);
});
register('hold stops on pointercancel',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  const pointerId=await p.evaluate(()=>card.hold?.pointerId);assert(Number.isInteger(pointerId));await action(p,'volume:up').dispatchEvent('pointercancel',{pointerId,bubbles:true});const before=(await calls(p)).length;await p.clock.runFor(1000);await p.mouse.up();
  assert.equal((await calls(p)).length,before);
});
register('hold stops when target becomes unavailable',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  await p.evaluate(()=>card.hass=makeHass('unavailable')); const before=(await calls(p)).length;await p.clock.runFor(1000);await p.mouse.up();
  const extra=(await calls(p)).length-before;console.log('METRIC after_unavailable',extra);assert.equal(extra,0);
});
register('source change preserves key focus in options',async p=>{
  await click(p,'tab:sources');await p.locator('vz-tv-remote-v2 button[data-action="source"]').first().focus();
  assert(await p.evaluate(()=>{const b=card.shadowRoot.activeElement;const h=makeHass();h.states['media_player.audit_a'].attributes.source='Netflix';card.hass=h;return card.shadowRoot.activeElement===b;}));
});


register('slow repeat has one pending request and recovers after settlement',async p=>{
  await p.evaluate(()=>window.behavior='pending');await p.clock.install();
  const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(3500);
  assert.equal((await calls(p)).length,1);console.log('METRIC fixed_pending_after_3500ms',1);
  await p.evaluate(()=>window.deferred[0].resolve());await p.clock.runFor(160);
  assert.equal((await calls(p)).length,2);await p.mouse.up();
  await p.evaluate(()=>window.deferred[1].resolve()); await p.clock.runFor(1000);
  assert.equal((await calls(p)).length,2);
});
register('manual commands have bounded pending count and recover',async p=>{
  await p.evaluate(()=>window.behavior='pending');
  await click(p,'key:UP');await click(p,'key:DOWN');await click(p,'key:LEFT');
  assert.equal((await calls(p)).length,2);
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('attesa'));
  await p.evaluate(()=>window.deferred[0].resolve());
  await click(p,'key:LEFT');assert.equal((await calls(p)).length,3);
  await p.evaluate(()=>{window.deferred[1].resolve();window.deferred[2].resolve()});
});
register('failed repeating command stops and normal gesture recovers',async p=>{
  await p.evaluate(()=>window.behavior='reject');await p.clock.install();
  const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();
  await p.clock.runFor(2500);await p.mouse.up();
  assert.equal((await calls(p)).length,1);
  await p.evaluate(()=>window.behavior='resolve');await click(p,'volume:up');assert.equal((await calls(p)).length,2);
});
register('lost connection invalidates repeat and reconnect allows a new click',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  await p.evaluate(()=>card.hass=makeHass('on',[],false));const before=(await calls(p)).length;
  await p.clock.runFor(1000);await p.mouse.up();assert.equal((await calls(p)).length,before);
  await p.evaluate(()=>card.hass=makeHass());await click(p,'key:UP');assert.equal((await calls(p)).length,before+1);
});
register('visibility loss prevents further repeat calls',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  const before=(await calls(p)).length;
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await p.clock.runFor(1000);await p.mouse.up();
  assert.equal((await calls(p)).length,before);
});
register('non-primary second pointer cannot replace active hold',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(800);
  await action(p,'volume:down').dispatchEvent('pointerdown',{button:0,pointerId:22,isPrimary:false,bubbles:true});
  await action(p,'volume:down').dispatchEvent('pointerup',{pointerId:22,isPrimary:false,bubbles:true});
  await p.clock.runFor(600);await p.mouse.up();const c=await calls(p);
  assert(c.length>=5);assert(c.every(x=>x.service==='volume_up'));
});
register('keyboard activation remains usable after a cancelled long hold',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(800);
  const pointerId=await p.evaluate(()=>card.hold?.pointerId);assert(Number.isInteger(pointerId));await action(p,'volume:up').dispatchEvent('pointercancel',{pointerId,bubbles:true});await p.mouse.up();
  const before=(await calls(p)).length;await action(p,'volume:up').focus();await p.keyboard.press('Enter');
  assert.equal((await calls(p)).length,before+1);
});
register('short hold cancelled before threshold cannot issue a late command',async p=>{
  await p.clock.install();const b=await action(p,'key:HOME').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(300);
  await p.evaluate(()=>window.dispatchEvent(new Event('blur')));await p.clock.runFor(1500);await p.mouse.up();
  assert.equal((await calls(p)).length,0);
});
register('invalid config preserves valid prior entity and rejects external route',async p=>{
  assert(await p.evaluate(()=>{
    let rejected=0;for(const c of [{entity:'light.audit_x'},{entity:'media_player.audit_b',back_path:'//example.invalid'},{entity:'media_player.audit_b',sound_outputs:[1]}]){
      try{card.setConfig(c)}catch{rejected++;}
    }
    return rejected===3 && card.config.entity==='media_player.audit_a';
  }));
  await click(p,'key:UP');assert.equal((await calls(p))[0].data.entity_id,'media_player.audit_a');
});
register('unknown power target is blocked and known off supports wake',async p=>{
  await p.evaluate(()=>card.hass=makeHass('unknown'));await click(p,'power');assert.equal((await calls(p)).length,0);
  await p.evaluate(()=>card.hass=makeHass('off'));await click(p,'power');assert.equal((await calls(p))[0].service,'turn_on');
});
register('feature and service availability prevent unsupported actions',async p=>{
  await p.evaluate(()=>{const h=makeHass();h.states['media_player.audit_a'].attributes.supported_features=128|256|2048;h.services={media_player:{select_source:{},turn_on:{},turn_off:{}}};card.hass=h});
  await click(p,'volume:up');await click(p,'key:UP');assert.equal((await calls(p)).length,0);
  await click(p,'app:0');assert.equal((await calls(p))[0].service,'select_source');
});
register('volume feature changes cancel active repeat',async p=>{
  await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1000);
  const before=(await calls(p)).length;
  await p.evaluate(()=>{const h=makeHass();h.states['media_player.audit_a'].attributes.supported_features=256;card.hass=h;});
  await p.clock.runFor(1000);await p.mouse.up();assert.equal((await calls(p)).length,before);
});
register('favorite mapping uses actual installed source',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',app_sources:{Netflix:'Demo installed app'}});card.hass=makeHass('on',['Demo installed app'])});
  await click(p,'app:0');assert.equal((await calls(p))[0].data.source,'Demo installed app');
});
register('configured sound outputs respect advertised list',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',sound_outputs:['external_arc','external_optical']});const h=makeHass();h.states['media_player.audit_a'].attributes.sound_output_list=['external_arc','headphone'];card.hass=h});
  await click(p,'tab:sound');const buttons=p.locator('vz-tv-remote-v2 button[data-action="sound"]');
  assert.equal(await buttons.count(),1);await buttons.first().click();
  assert.equal((await calls(p))[0].data.sound_output,'external_arc');
});
register('model-dependent record and channel key overrides remain usable',async p=>{
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_a',record_command:'media.controls/Record',channel_list_button:'GUIDE'}));
  await click(p,'media:record');await click(p,'channels');
  const c=await calls(p);assert.deepEqual(c.map(x=>[x.service,x.data.command||x.data.button]),[['command','media.controls/Record'],['button','GUIDE']]);
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_a'}));await click(p,'media:record');assert.equal((await calls(p))[2].data.button,'RECORD');
});
register('configured local return route is used in dashboard navigation',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',back_path:'/dashboard-a/home'});history.pushState=(state,title,path)=>window.navigationTarget=path;window.addEventListener('location-changed',()=>window.navigationNotified=true);});
  await click(p,'back');assert(await p.evaluate(()=>navigationTarget==='/dashboard-a/home'&&navigationNotified));
});
register('optional popup dependency has a safe local fallback',async p=>{
  await p.evaluate(()=>{customElements.define('card-channel-pad',class extends HTMLElement{});});
  await click(p,'channels');assert.equal((await calls(p)).length,0);
  assert(await p.evaluate(()=>card.page==='keypad'&&card.shadowRoot.querySelector('.feedback').textContent.includes('Popup')));
});
register('Browser Mod event remains browser-local when consumer is present',async p=>{
  await p.evaluate(()=>{customElements.define('card-channel-pad',class extends HTMLElement{});window.browser_mod={service(){}};document.body.addEventListener('ll-custom',event=>window.popup=event.detail)});
  await click(p,'channels');assert.equal((await calls(p)).length,0);
  assert(await p.evaluate(()=>card.page==='remote'&&popup.browser_mod.data.content.entity==='media_player.audit_a'));
});
register('preview removes embedded active card and blocks commands',async p=>{
  await p.evaluate(()=>window.loadCardHelpers=async()=>({createCardElement:()=>document.createElement('div')}));
  await click(p,'tab:info');await p.waitForFunction(()=>card.shadowRoot.querySelector('[data-native]')?.firstElementChild);
  await p.evaluate(()=>card.preview=true);
  assert(await p.evaluate(()=>!card.shadowRoot.querySelector('[data-native]').firstElementChild));
  await click(p,'key:INFO');assert.equal((await calls(p)).length,0);
  await p.evaluate(()=>card.preview=false);
  await p.waitForFunction(()=>card.shadowRoot.querySelector('[data-native]')?.firstElementChild);
});
register('delayed child mount cannot attach stale target after reconfiguration',async p=>{
  await p.evaluate(()=>{window.loadCardHelpers=()=>new Promise(resolve=>window.helperResolve=resolve)});
  await click(p,'tab:info');await p.evaluate(()=>{window.oldHost=card.shadowRoot.querySelector('[data-native]');window.oldResolve=window.helperResolve;card.setConfig({entity:'media_player.audit_b'});});
  await p.evaluate(()=>{const helpers={createCardElement(cfg){const c=document.createElement('div');c.config=cfg;return c;}};window.oldResolve(helpers);window.helperResolve(helpers);});
  await p.waitForFunction(()=>card.shadowRoot.querySelector('[data-native]')?.firstElementChild);
  assert(await p.evaluate(()=>!oldHost.firstElementChild&&card.shadowRoot.querySelector('[data-native]').firstElementChild.config.entity==='media_player.audit_b'));
});
register('newer success is not overwritten by an older rejected command',async p=>{
  await p.evaluate(()=>window.behavior='pending');await click(p,'key:UP');await click(p,'key:DOWN');
  await p.evaluate(()=>deferred[1].resolve());await p.evaluate(()=>deferred[0].reject(new Error('older failure')));
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');
});
register('stale result from prior target cannot overwrite new target feedback',async p=>{
  await p.evaluate(()=>window.behavior='pending');await click(p,'key:UP');
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_b'}));await click(p,'key:UP');
  await p.evaluate(()=>deferred[1].reject(new Error('B failure')));await p.evaluate(()=>deferred[0].resolve());
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'B failure');
});
register('service timeout stops repeat without releasing an unresolved reservation',async p=>{
  await p.evaluate(()=>window.behavior='pending');await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(13000);
  assert.equal((await calls(p)).length,1);
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('ritardo'));
  await p.mouse.up();await p.evaluate(()=>deferred[0].resolve());
  await p.evaluate(()=>window.behavior='resolve');await click(p,'volume:up');
  assert.equal((await calls(p)).length,2);
});


register('100 identical synthetic HA snapshots create no child-list mutations',async p=>{
  const count=await p.evaluate(async()=>{
    let mutations=0;const observer=new MutationObserver(records=>mutations+=records.filter(x=>x.type==='childList').length);
    observer.observe(card.shadowRoot,{subtree:true,childList:true});
    for(let i=0;i<100;i++) card.hass=makeHass();
    await Promise.resolve();observer.disconnect();return mutations;
  });
  console.log('METRIC child_list_mutations_100_identical_snapshots',count);assert.equal(count,0);
});


register('configured IR wake script is called once, even without webOS TURN_ON feature',async p=>{
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});
    const h=makeHass('off');h.states['media_player.audit_a'].attributes.supported_features=256;h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;
  });
  await click(p,'power');await click(p,'power');
  assert.deepEqual((await calls(p)).map(x=>[x.domain,x.service,x.data.entity_id]),[['script','turn_on','script.audit_wake']]);
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('conferma'));
});
register('wake confirmation enables ordinary turn_off on the television target',async p=>{
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;
  });
  await click(p,'power');
  await p.evaluate(()=>{const h=makeHass('on');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;});
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');
  await click(p,'power');
  assert.deepEqual((await calls(p)).map(x=>[x.domain,x.service,x.data.entity_id]),[['script','turn_on','script.audit_wake'],['media_player','turn_off','media_player.audit_a']]);
});
register('missing or already running script blocks wake without falling back to webOS',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});card.hass=makeHass('off')});
  await click(p,'power');assert.equal((await calls(p)).length,0);
  await p.evaluate(()=>{const h=makeHass('off');h.states['script.audit_wake']={state:'on',attributes:{}};card.hass=h});
  await click(p,'power');assert.equal((await calls(p)).length,0);
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('esecuzione'));
});
register('invalid wake configuration cannot target an unrelated entity or multiple scripts',async p=>{
  assert(await p.evaluate(()=>{
    let rejected=0;for(const power_on_script of ['light.audit_x',['script.audit_wake','script.other'],'script.audit_wake,script.other']){
      try{card.setConfig({entity:'media_player.audit_a',power_on_script});}catch{rejected++;}
    }return rejected===3 && !card.config.power_on_script;
  }));
});
register('wake timeout warns without automatic IR retries',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});
  await click(p,'power');await p.clock.runFor(91000);
  assert.equal((await calls(p)).length,1);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('non confermata'));
});
register('reconfiguration of the same TV does not duplicate pending wake requests',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});
  await click(p,'power');
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',name:'New label'}));
  await click(p,'power');assert.equal((await calls(p)).length,1);
});
register('failed wake script reports error and allows an explicit subsequent retry',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;window.behavior='reject'});
  await click(p,'power');assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'Synthetic failure');
  await p.evaluate(()=>window.behavior='resolve');await click(p,'power');assert.equal((await calls(p)).length,2);
});
register('preview and unknown TV status cannot invoke the configured IR script',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;card.preview=true});
  await click(p,'power');assert.equal((await calls(p)).length,0);
  await p.evaluate(()=>{card.preview=false;const h=makeHass('unknown');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});
  await click(p,'power');assert.equal((await calls(p)).length,0);
});
register('wake reservations remain independent across reconfigured targets',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['media_player.audit_b'].state='off';h.states['script.audit_wake']={state:'off',attributes:{}};h.states['script.audit_wake_b']={state:'off',attributes:{}};card.hass=h});
  await click(p,'power');
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_b',power_on_script:'script.audit_wake_b'}));await click(p,'power');
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'}));await click(p,'power');
  assert.deepEqual((await calls(p)).map(x=>x.data.entity_id),['script.audit_wake','script.audit_wake_b']);
});


register('IR waits for continuous standby before a single script invocation',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power',power_on_standby_watts:15,power_on_standby_seconds:15});
    window.standbyHass=(watts,tv='off',age=0)=>{
      const h=makeHass(tv);const when=new Date(Date.now()-age).toISOString();
      h.states['media_player.audit_a'].last_changed=when;
      h.states['script.audit_wake']={state:'off',attributes:{}};
      h.states['sensor.audit_power']={state:String(watts),attributes:{unit_of_measurement:'W'},last_changed:when};
      return h;
    };
    card.hass=standbyHass(40);
  });
  await click(p,'power');await click(p,'power');await p.clock.runFor(5000);
  assert.equal((await calls(p)).length,0);
  await p.evaluate(()=>card.hass=standbyHass(0));
  await p.clock.runFor(14000);assert.equal((await calls(p)).length,0);
  await p.clock.runFor(1100);
  assert.deepEqual((await calls(p)).map(x=>[x.domain,x.service,x.data.entity_id]),[['script','turn_on','script.audit_wake']]);
  await p.clock.runFor(20000);assert.equal((await calls(p)).length,1);
});
register('stable standby timestamps permit immediate single IR wake',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');const before=new Date(Date.now()-20000).toISOString();
    h.states['media_player.audit_a'].last_changed=before;
    h.states['script.audit_wake']={state:'off',attributes:{}};
    h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:before};
    card.hass=h;
  });
  await click(p,'power');assert.equal((await calls(p)).length,1);
});
register('recent TV off timestamp gates wake even if sensor already reads low',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');
    h.states['media_player.audit_a'].last_changed=new Date().toISOString();
    h.states['script.audit_wake']={state:'off',attributes:{}};
    h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date(Date.now()-60000).toISOString()};
    card.hass=h;
  });
  await click(p,'power');assert.equal((await calls(p)).length,0);
  await p.clock.runFor(15000);assert.equal((await calls(p)).length,1);
});
register('transient high power resets standby dwell and still sends at most one IR wake',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};window.h=h;
    window.setPower=(w)=>{const copy={...h,states:{...h.states,'sensor.audit_power':{state:String(w),attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()}}};card.hass=copy;};
    setPower(0);
  });
  await click(p,'power');await p.clock.runFor(8000);
  await p.evaluate(()=>setPower(25));await p.clock.runFor(1000);
  await p.evaluate(()=>setPower(0));await p.clock.runFor(14000);assert.equal((await calls(p)).length,0);
  await p.clock.runFor(1005);assert.equal((await calls(p)).length,1);
});
register('missing malformed or non-W power data times out with no IR action',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};
    h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'kW'},last_changed:new Date().toISOString()};card.hass=h;
  });
  await click(p,'power');await p.clock.runFor(61000);
  assert.equal((await calls(p)).length,0);
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Nessun comando IR'));
});
register('reconfiguration or navigation cancels unsent standby wake',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    const cfg={entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'};
    card.setConfig(cfg);window.wakeCfg=cfg;const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};
    h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h;
  });
  await click(p,'power');await p.clock.runFor(5000);await p.evaluate(()=>card.setConfig({...wakeCfg,name:'changed'}));await p.clock.runFor(20000);assert.equal((await calls(p)).length,0);
});
register('hidden page cancels queued IR before it can fire',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h;
  });
  await click(p,'power');await p.clock.runFor(5000);
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await p.clock.runFor(20000);assert.equal((await calls(p)).length,0);
});
register('standby wake cancels if TV turns on independently before IR is sent',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h;
  });
  await click(p,'power');await p.clock.runFor(5000);
  await p.evaluate(()=>card.hass=makeHass('on'));await p.clock.runFor(20000);
  assert.equal((await calls(p)).length,0);
});
register('standby config requires single sensor and bounded numeric thresholds',async p=>{
  assert(await p.evaluate(()=>{
    const base={entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'};
    let rejected=0;for(const c of [{...base,power_on_sensor:'switch.audit'},{...base,power_on_standby_watts:-1},{...base,power_on_standby_seconds:61},{...base,power_on_script:undefined}]){try{card.setConfig(c)}catch{rejected++;}}
    return rejected===4;
  }));
});
register('app confirmation waits for actual source and rejects duplicate click',async p=>{
  await click(p,'app:0');
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('conferma'));
  await click(p,'app:0');assert.equal((await calls(p)).length,1);
  await p.evaluate(()=>{const h=makeHass();h.states['media_player.audit_a'].attributes.source='Netflix';card.hass=h});
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');
});
register('unconfirmed app request times out with no automatic relaunch',async p=>{
  await p.clock.install();await click(p,'app:0');await p.clock.runFor(46000);
  assert.equal((await calls(p)).length,1);
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('non confermata'));
});
register('latest app confirmation is not cleared by stale previous source',async p=>{
  await p.evaluate(()=>card.hass=makeHass('on',['Netflix','Prime Video']));
  await click(p,'app:0');await click(p,'app:1');
  await p.evaluate(()=>{const h=makeHass('on',['Netflix','Prime Video']);h.states['media_player.audit_a'].attributes.source='Netflix';card.hass=h});
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('conferma'));
  await p.evaluate(()=>{const h=makeHass('on',['Netflix','Prime Video']);h.states['media_player.audit_a'].attributes.source='Prime Video';card.hass=h});
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');
});
register('source confirmation is cancelled when target changes',async p=>{
  await p.clock.install();await click(p,'app:0');
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_b'}));await p.clock.runFor(46000);
  assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');
});


register('visibility cancellation replaces stale standby feedback with explicit cancellation',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{
    card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h;
  });
  await click(p,'power');
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('annullata'));
  await p.clock.runFor(20000);assert.equal((await calls(p)).length,0);
});

runBrowserTests(tests, setup);
