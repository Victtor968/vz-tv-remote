const { browserName, runBrowserTests } = require('./browser-runtime.cjs');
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


register('expired sensor snapshot must not authorize IR toggle',async p=>{
 await p.clock.install(); await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const old=new Date(Date.now()-86400000).toISOString();
  h.states['media_player.audit_a'].last_changed=old;
  h.states['script.audit_wake']={state:'off',attributes:{}};
  h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:old,last_updated:old,last_reported:old}; card.hass=h;
 });await click(p,'power');assert.equal((await calls(p)).length,0);
});
register('two cards sharing a wake script must not duplicate toggle intent',async p=>{
 await p.evaluate(()=>{
  const c={entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'};
  const old=new Date(Date.now()-20000).toISOString(), h=makeHass('off');h.states['media_player.audit_a'].last_changed=old;
  h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',last_changed:old,attributes:{unit_of_measurement:'W'}};
  card.setConfig(c);card.hass=h;const other=document.createElement('vz-tv-remote-v2');document.body.appendChild(other);other.setConfig(c);other.hass=h;
  for(const instance of [card,other]) instance.shadowRoot.querySelector('[data-action=power]').click();
 });assert.equal((await calls(p)).length,1);
});
register('unconfirmed app still warns after unrelated volume action',async p=>{
 await p.clock.install();await click(p,'app:0');await click(p,'volume:up');await p.clock.runFor(46000);
 assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('non confermata'));
});
register('pagehide cancels an unsent standby wake even before visibilitychange',async p=>{
 await p.clock.install();await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',last_changed:new Date().toISOString(),attributes:{unit_of_measurement:'W'}};card.hass=h;
 });await click(p,'power');await p.evaluate(()=>window.dispatchEvent(new Event('pagehide')));await p.clock.runFor(16000);assert.equal((await calls(p)).length,0);
});
register('positive control fresh stable standby still sends one request',async p=>{
 await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const old=new Date(Date.now()-20000).toISOString();h.states['media_player.audit_a'].last_changed=old;h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',last_changed:old,last_updated:old,last_reported:new Date().toISOString(),attributes:{unit_of_measurement:'W'}};card.hass=h;
 });await click(p,'power');assert.equal((await calls(p)).length,1);
});

register('fresh report obtained from HA REST allows unchanged standby after new dwell',async p=>{
 await p.clock.install();await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const old=new Date(Date.now()-86400000).toISOString();
  h.states['media_player.audit_a'].last_changed=old;h.states['script.audit_wake']={state:'off',attributes:{}};
  h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:old,last_updated:old};
  window.reads=[];h.callApi=async(method,path)=>{reads.push([method,path]);return {...h.states['sensor.audit_power'],entity_id:'sensor.audit_power',last_reported:new Date().toISOString()}};
  card.hass=h;
 });await click(p,'power');await p.clock.runFor(10000);assert.equal((await calls(p)).length,0);
 await p.clock.runFor(6000);assert.equal((await calls(p)).length,1);assert.deepEqual(await p.evaluate(()=>reads),[['GET','states/sensor.audit_power'],['GET','states/sensor.audit_power']]);
});
register('stale or denied REST report does not authorize or retry',async p=>{
 await p.clock.install();await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const old=new Date(Date.now()-86400000).toISOString();h.states['media_player.audit_a'].last_changed=old;
  h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',last_changed:old,attributes:{unit_of_measurement:'W'}};
  window.reads=0;h.callApi=async()=>{reads++;throw new Error('Forbidden')};card.hass=h;
 });await click(p,'power');await p.evaluate(()=>card.hass={...card._hass});await p.clock.runFor(61000);
 assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>reads),1);
});
register('late successful REST response after pagehide cannot send IR',async p=>{
 await p.clock.install();await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const old=new Date(Date.now()-86400000).toISOString();h.states['media_player.audit_a'].last_changed=old;
  h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',last_changed:old,attributes:{unit_of_measurement:'W'}};
  h.callApi=()=>new Promise(resolve=>window.resolvePower=()=>resolve({...h.states['sensor.audit_power'],entity_id:'sensor.audit_power',last_reported:new Date().toISOString()}));card.hass=h;
 });await click(p,'power');await p.evaluate(()=>{window.dispatchEvent(new Event('pagehide'));resolvePower()});await p.clock.runFor(60000);assert.equal((await calls(p)).length,0);
});
register('future malformed or restored sensor reports are rejected',async p=>{
 await p.clock.install();await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const old=new Date(Date.now()-20000).toISOString();h.states['media_player.audit_a'].last_changed=old;h.states['script.audit_wake']={state:'off',attributes:{}};
  h.states['sensor.audit_power']={state:'0',last_changed:old,last_reported:new Date(Date.now()+3600000).toISOString(),attributes:{unit_of_measurement:'W'}};card.hass=h;window.h=h;
 });await click(p,'power');await p.evaluate(()=>{h.states['sensor.audit_power']={...h.states['sensor.audit_power'],last_reported:'invalid'};card.hass={...h};h.states['sensor.audit_power']={...h.states['sensor.audit_power'],last_reported:new Date().toISOString(),attributes:{unit_of_measurement:'W',restored:true}};card.hass={...h}});
 await p.clock.runFor(61000);assert.equal((await calls(p)).length,0);
});
register('same target reservation survives removal and releases after confirmed active state',async p=>{
 await p.evaluate(()=>{const cfg={entity:'media_player.audit_a',power_on_script:'script.audit_wake'};const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.setConfig(cfg);card.hass=h;card.shadowRoot.querySelector('[data-action=power]').click();card.remove();const c=document.createElement('vz-tv-remote-v2');document.body.append(c);c.setConfig(cfg);c.hass=h;window.card=c;c.shadowRoot.querySelector('[data-action=power]').click()});
 assert.equal((await calls(p)).length,1);await p.evaluate(()=>{const on=makeHass('on');on.states['script.audit_wake']={state:'off',attributes:{}};card.hass=on;const off=makeHass('off');off.states['script.audit_wake']={state:'off',attributes:{}};card.hass=off;card.shadowRoot.querySelector('[data-action=power]').click()});assert.equal((await calls(p)).length,2);
});
register('same configured script is reserved across different target cards',async p=>{
 await p.evaluate(()=>{const h=makeHass('off');h.states['media_player.audit_b'].state='off';h.states['script.audit_wake']={state:'off',attributes:{}};
 card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});card.hass=h;const c=document.createElement('vz-tv-remote-v2');document.body.append(c);c.setConfig({entity:'media_player.audit_b',power_on_script:'script.audit_wake'});c.hass=h;card.shadowRoot.querySelector('[data-action=power]').click();c.shadowRoot.querySelector('[data-action=power]').click()});assert.equal((await calls(p)).length,1);
});
register('unsupported service and extra target payload do not reach backend',async p=>{
 await p.evaluate(async()=>{await card.call('light','turn_on',{entity_id:'light.unrelated'});await card.call('webostv','button',{button:'UP',device_id:'another'});await card.call('webostv','button',{button:[]})});assert.equal((await calls(p)).length,0);await click(p,'key:UP');assert.equal((await calls(p)).length,1);
});
register('structured backend error and credential-like error are not displayed verbatim',async p=>{
 await p.evaluate(()=>{card.hass={...makeHass(),callService:async()=>{throw {message:'synthetic private canary',code:'unauthorized'}}}});await click(p,'key:UP');assert(!(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('canary'));await p.evaluate(()=>{card.hass={...makeHass(),callService:async()=>{throw new Error('token synthetic-canary')}}});await click(p,'key:DOWN');assert(!(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('canary'));
});
register('unchanged unrelated snapshots skip full rendering and relevant changes render',async p=>{
 const result=await p.evaluate(()=>{let renders=0;const actual=card.update.bind(card);card.update=()=>{renders++;actual()};const old=card._hass;for(let i=0;i<100;i++)card.hass={...old,states:{...old.states,'sensor.other':{state:String(i)}}};const skipped=renders;card.hass=makeHass('off');return [skipped,renders,card.shadowRoot.querySelector('[data-state]').textContent]});console.log('METRIC update_calls_unrelated_100',result[0]);assert.deepEqual(result,[0,1,'Spenta']);
});
register('configured IR wake cannot be bypassed through embedded native card while off',async p=>{
 await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});card.hass=makeHass('off');window.loadCardHelpers=async()=>({createCardElement:()=>document.createElement('div')})});await click(p,'tab:info');await p.waitForFunction(()=>card.shadowRoot.querySelector('[data-native]')?.firstElementChild);assert(await p.evaluate(()=>card.shadowRoot.querySelector('[data-native]').inert));await p.evaluate(()=>card.hass=makeHass());assert(!(await p.evaluate(()=>card.shadowRoot.querySelector('[data-native]').inert)));
});
register('same-origin secure tabs use Web Locks to prevent overlapping IR attempts',async p=>{
 const context=p.context();
 // WebKit cannot navigate to the intercepted HTTPS fixture with offline mode.
 // The context-wide route still aborts every request except the exact in-memory pages.
 if(browserName!=='chromium') await context.setOffline(false);
 const a=await context.newPage(),b=await context.newPage();
 for(const tab of [a,b]){
  await tab.route('https://audit.invalid/',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));await tab.goto('https://audit.invalid/');await tab.addScriptTag({path:source});
  await tab.evaluate(()=>{window.calls=[];const h={connected:true,states:{'media_player.audit_a':{state:'off',attributes:{}},'script.audit_wake':{state:'off',attributes:{}}},callService:async(...a)=>calls.push(a)};window.card=document.createElement('vz-tv-remote-v2');document.body.append(card);card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});card.hass=h});
  assert(await tab.evaluate(()=>Boolean(navigator.locks?.request)));
 }
 await a.evaluate(()=>card.shadowRoot.querySelector('[data-action=power]').click());await a.waitForFunction(()=>calls.length===1);
 await b.evaluate(()=>card.shadowRoot.querySelector('[data-action=power]').click());await b.waitForFunction(()=>card.shadowRoot.querySelector('.feedback').textContent.includes('altra scheda'));assert.equal((await calls(b)).length,0);
 await a.evaluate(()=>{const h=card._hass;card.hass={...h,states:{...h.states,'media_player.audit_a':{state:'on',attributes:{}}}}});await a.waitForFunction(()=>card.wakeRequests.size===0);
 await b.evaluate(()=>card.shadowRoot.querySelector('[data-action=power]').click());await b.waitForFunction(()=>calls.length===1);
});

register('fresh but contradictory server power report blocks final IR dispatch',async p=>{
 await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');const before=new Date(Date.now()-20000).toISOString();h.states['media_player.audit_a'].last_changed=before;h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:before,last_reported:new Date().toISOString()};
  window.reads=0;h.callApi=async()=>{reads++;return {...h.states['sensor.audit_power'],state:'45',entity_id:'sensor.audit_power'}};card.hass=h;
 });await click(p,'power');assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>reads),1);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Nessun comando IR'));
});
register('clock discontinuity cancels pending standby rather than assuming dwell',async p=>{
 await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',last_changed:new Date().toISOString(),attributes:{unit_of_measurement:'W'}};card.hass=h;});await click(p,'power');const time=await p.evaluate(()=>Date.now());await p.clock.setSystemTime(time+3600000);await p.evaluate(()=>card.hass={...card._hass});assert.equal((await calls(p)).length,0);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Nessun comando IR'));
});
register('card sizing API and invalid max-age constraints',async p=>{
 const result=await p.evaluate(()=>{let errors=0;for(const value of [0,601,'120',5]){try{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power',power_on_sensor_max_age_seconds:value})}catch{errors++}}return [card.getCardSize(),card.getGridOptions(),errors]});assert.deepEqual(result,[9,{columns:12,rows:'auto'},4]);
});

register('unresolved power read is bounded across standby timeouts and explicit retries',async p=>{
 await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');const before=new Date(Date.now()-86400000).toISOString();h.states['media_player.audit_a'].last_changed=before;h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:before};window.reads=0;h.callApi=()=>{reads++;return new Promise(resolve=>window.finishRead=resolve)};card.hass=h});await click(p,'power');await p.clock.runFor(61000);await click(p,'power');assert.equal(await p.evaluate(()=>reads),1);assert.equal((await calls(p)).length,0);await p.evaluate(()=>finishRead(null));await click(p,'power');assert.equal(await p.evaluate(()=>reads),2);assert.equal((await calls(p)).length,0);
});

register('invalid configuration and unauthorized action payloads fail closed', async p=>{
  const result=await p.evaluate(async()=>{
    const base={entity:'media_player.audit_a'};
    const bad=[{name:5},{record_command:[]},{channel_list_button:''},{app_sources:null},{app_sources:{Netflix:3}},{app_sources:[]}];
    let rejected=0;for(const options of bad){try{card.setConfig({...base,...options})}catch{rejected++;}}
    card.setConfig({...base,power_on_script:'script.audit_wake',sound_outputs:['external_arc']});
    const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;
    await card.call('script','turn_on',{entity_id:'script.audit_other'});
    await card.call('media_player','turn_on',{});
    await card.call('media_player','turn_on',null);
    await card.call('media_player','turn_on',[]);
    card.hass=makeHass();await card.call('webostv','select_sound_output',{sound_output:'unexpected'});
    const before=calls.length;await card.call('media_player','turn_off');
    return {rejected,before,after:calls.length,last:calls.at(-1)?.service};
  });assert.deepEqual(result,{rejected:6,before:0,after:1,last:'turn_off'});
});
register('apps and output lists preserve focus and handle unknown or empty capabilities',async p=>{
  await click(p,'tab:apps');const source=p.locator('vz-tv-remote-v2 button[data-action="source"][data-value="Netflix"]');await source.focus();
  const retained=await p.evaluate(()=>{const h=makeHass('on',['HDMI 1','Netflix','Prime Video']);card.hass=h;return card.shadowRoot.activeElement?.dataset.value});assert.equal(retained,'Netflix');
  await p.evaluate(()=>card.hass=makeHass('on',[]));assert((await p.evaluate(()=>card.shadowRoot.querySelector('[data-options]').textContent)).includes('Accendi il televisore'));
  await click(p,'tab:remote');await p.evaluate(()=>card.setConfig({entity:'media_player.audit_a',sound_outputs:['unknown_vendor_output']}));await click(p,'tab:sound');
  assert.equal(await p.locator('vz-tv-remote-v2 button[data-value="unknown_vendor_output"]').textContent(),'unknown_vendor_output');
  await p.evaluate(()=>card.setConfig({entity:'media_player.audit_a',sound_outputs:[]}));assert((await p.evaluate(()=>card.shadowRoot.querySelector('[data-options]').textContent)).includes('Nessuna uscita'));
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a'});const h=makeHass();h.states['media_player.audit_a'].attributes.sound_output_list=['headphone'];card.hass=h});
  assert.equal(await p.locator('vz-tv-remote-v2 button[data-value="headphone"]').count(),1);
});
register('unconfigured render and native mount survive detach without duplicate or stale UI',async p=>{
  await p.evaluate(()=>{const c=document.createElement('vz-tv-remote-v2');c.renderPage();c.page='info';document.body.append(c);c.remove();window.mountCalls=0;window.loadCardHelpers=()=>{mountCalls++;return new Promise((resolve,reject)=>{window.resolveNative=resolve;window.rejectNative=reject})}});
  await click(p,'tab:info');await p.evaluate(()=>{card.mountNative();card.remove();document.body.appendChild(card);window.resolveNative({createCardElement:()=>document.createElement('div')})});await p.waitForFunction(()=>card.shadowRoot.querySelector('[data-native]')?.firstElementChild);
  assert.equal(await p.evaluate(()=>mountCalls),1);
  await click(p,'tab:remote');await click(p,'tab:info');await p.evaluate(()=>{window.previousNativeHost=card.shadowRoot.querySelector('[data-native]')});await click(p,'tab:remote');await p.evaluate(()=>rejectNative(new Error('Synthetic stale helper failure')));
  assert.equal(await p.evaluate(()=>previousNativeHost.textContent),'');
});
register('sent wake reservation survives preview entry and exit, then confirms',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});await click(p,'power');
  await p.evaluate(()=>{card.preview=true;card.preview=true;card.preview=false});assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('conferma'));
  await click(p,'power');assert.equal((await calls(p)).length,1);await p.evaluate(()=>card.hass=makeHass());assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);
});
register('unavailable, malformed, negative and missing power reports cannot authorize IR',async p=>{
  await p.clock.install();await p.evaluate(()=>{const c={entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'};card.setConfig(c);const h=makeHass('off');const before=new Date(Date.now()-20000).toISOString();h.states['media_player.audit_a'].last_changed=before;h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'unknown',last_changed:before,attributes:{unit_of_measurement:'W'}};card.hass=h;window.testH=h;});await click(p,'power');
  await p.evaluate(()=>{for(const value of ['not-a-number','-1','1x','',null]){const data={...testH.states,'sensor.audit_power':{...testH.states['sensor.audit_power'],state:value}};card.hass={...testH,states:data}};const states={...testH.states};delete states['sensor.audit_power'];card.hass={...testH,states}});await p.clock.runFor(61000);assert.equal((await calls(p)).length,0);
});
register('cancelled lock acquisition cannot send IR when asynchronous locks arrive later',async p=>{
  await p.evaluate(()=>{Object.defineProperty(navigator,'locks',{configurable:true,value:{request(_name,_opts,callback){return new Promise(resolve=>window.releaseSyntheticLock=()=>resolve(callback({name:'synthetic'})))}}});card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});await click(p,'power');
  await p.evaluate(()=>{card.hass={...card._hass};window.dispatchEvent(new Event('pagehide'));releaseSyntheticLock()});assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);
});
register('script becoming occupied during standby cancels the unsent request',async p=>{
  await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h});await click(p,'power');await p.clock.runFor(5000);
  await p.evaluate(()=>{const h=card._hass;card.hass={...h,states:{...h.states,'script.audit_wake':{state:'on',attributes:{}}}}});await p.clock.runFor(20000);
  assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('esecuzione'));
});
register('expired sent reservation is retired if card reconnects after a wall clock jump',async p=>{
  await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});await click(p,'power');await p.evaluate(()=>card.remove());const ts=await p.evaluate(()=>Date.now());await p.clock.setSystemTime(ts+92000);await p.evaluate(()=>document.body.appendChild(card));assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);assert.equal((await calls(p)).length,1);
});
register('late rejected wake response cannot overwrite a subsequent command error',async p=>{
  await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h;behavior='pending'});await click(p,'power');await p.evaluate(()=>{card.hass=makeHass();behavior='pending'});await click(p,'key:UP');await p.evaluate(()=>{deferred[1].reject(new Error('New command failed'));deferred[0].reject(new Error('Old wake failed'))});assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'New command failed');
});
register('late rejected source request cannot overwrite newer source confirmation',async p=>{
  await p.evaluate(()=>{card.hass=makeHass('on',['Netflix','HDMI 1','Prime Video']);behavior='pending'});await click(p,'app:0');await click(p,'app:1');await p.evaluate(()=>{deferred[0].reject(new Error('Old source failed'));deferred[1].resolve()});assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('conferma'));await p.evaluate(()=>{const h=makeHass('on',['Netflix','HDMI 1','Prime Video']);h.states['media_player.audit_a'].attributes.source='Prime Video';card.hass=h});assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');
});
register('older timeout cannot supersede the latest pending command',async p=>{
  await p.clock.install();await p.evaluate(()=>behavior='pending');await click(p,'key:UP');await p.clock.runFor(6000);await click(p,'key:DOWN');await p.clock.runFor(6500);assert.equal(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent),'');await p.clock.runFor(6000);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('ritardo'));await p.evaluate(()=>deferred.forEach(x=>x.resolve()));
});
register('optional channel card cannot open while TV is off',async p=>{
 await p.evaluate(()=>{customElements.define('card-channel-pad',class extends HTMLElement{});card.hass=makeHass('off');window.popups=0;card.addEventListener('ll-custom',()=>popups++)});await click(p,'channels');assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>popups),0);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('non disponibile'));
});
register('back navigation respects local page, preview, default path and non-action clicks',async p=>{
 await p.evaluate(()=>{history.pushState=(_state,_title,path)=>window.navigationTarget=path;window.navigationTarget=null});await click(p,'tab:apps');await click(p,'back');assert.equal(await p.evaluate(()=>card.page),'remote');assert.equal(await p.evaluate(()=>navigationTarget),null);await p.evaluate(()=>card.preview=true);await click(p,'back');assert.equal(await p.evaluate(()=>navigationTarget),null);await p.evaluate(()=>card.preview=false);await click(p,'back');assert.equal(await p.evaluate(()=>navigationTarget),'/home-2-0/home');
 await p.evaluate(()=>{card.shadowRoot.querySelector('main').click();const b=document.createElement('button');b.dataset.action='unexpected';card.shadowRoot.querySelector('main').append(b);b.click()});assert.equal((await calls(p)).length,0);
});
register('second pointer click during active hold is ignored',async p=>{
 await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();
 const active=await p.evaluate(()=>Boolean(card.hold));assert(active);await p.evaluate(()=>{const button=card.shadowRoot.querySelector('[data-action="key:UP"]');const ev=new MouseEvent('click',{bubbles:true,composed:true,detail:1});Object.defineProperty(ev,'pointerId',{value:card.hold.pointerId+10});button.dispatchEvent(ev)});assert.equal((await calls(p)).length,0);await p.mouse.up();assert((await calls(p)).every(x=>x.service!=='button'));
});
register('hold rechecks hidden state even if visibility event has not arrived',async p=>{
 await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.evaluate(()=>Object.defineProperty(document,'hidden',{value:true,configurable:true}));await p.clock.runFor(600);assert.equal(await p.evaluate(()=>Boolean(card.hold)),false);await p.mouse.up();assert.equal((await calls(p)).length,0);
});
register('hold stops before interval if service disappears before first repeat',async p=>{
 await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.evaluate(()=>card.hass={...card._hass,services:{media_player:{}}});await p.clock.runFor(1000);assert.equal(await p.evaluate(()=>Boolean(card.hold)),false);await p.mouse.up();assert.equal((await calls(p)).length,0);
});
register('active repeat rechecks hidden state between ticks without a visibility event',async p=>{
 await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(650);const before=(await calls(p)).length;assert(before>0);await p.evaluate(()=>Object.defineProperty(document,'hidden',{value:true,configurable:true}));await p.clock.runFor(600);assert.equal((await calls(p)).length,before);await p.mouse.up();assert.equal(await p.evaluate(()=>Boolean(card.hold)),false);
});


register('visible page event retains explicit standby intention',async p=>{
 await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h});await click(p,'power');await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});await p.clock.runFor(16000);assert.equal((await calls(p)).length,1);
});
register('unknown tab and missing accessible label remain local and recoverable',async p=>{
 await p.evaluate(()=>{const b=card.shadowRoot.querySelector('[data-action="key:UP"]');b.removeAttribute('aria-label');b.textContent='Synthetic label';card.updateControlHints();window.titleFallback=b.title;const tab=document.createElement('button');tab.dataset.action='tab:unknown';card.shadowRoot.querySelector('main').append(tab);tab.click()});assert.equal(await p.evaluate(()=>titleFallback),'Synthetic label');assert.equal((await calls(p)).length,0);await click(p,'tab:remote');await click(p,'key:UP');assert.equal((await calls(p)).length,1);
});
register('pointer cancellation suppresses a subsequent mouse click on the same button',async p=>{
 await p.clock.install();const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();
 await p.evaluate(()=>{const h=card.hold;h.button.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,composed:true,pointerId:h.pointerId}));const ev=new MouseEvent('click',{bubbles:true,composed:true,detail:1});Object.defineProperty(ev,'pointerId',{value:h.pointerId+10});h.button.dispatchEvent(ev)});assert.equal((await calls(p)).length,0);await p.mouse.up();assert.equal(await p.evaluate(()=>Boolean(card.hold)),false);
});
register('stale wake release cannot delete a newer reservation in the registry helper',async p=>{
 const ok=await p.evaluate(()=>{const older={target:'media_player.synthetic',script:'script.synthetic'},newer={target:'media_player.synthetic',script:'script.synthetic'};reserveWake(older);reserveWake(newer);releaseWake(older);const retained=findWake(newer.target,newer.script)===newer;releaseWake(newer);return retained&&!findWake(newer.target,newer.script)});assert(ok);
});
register('default endHold helper releases timer without command or pointer suppression',async p=>{
 await p.clock.install();const b=await action(p,'volume:down').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.evaluate(()=>{card.endHold()});await p.clock.runFor(1000);assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>Boolean(card.hold||card.suppressedPointer)),false);await p.mouse.up();
});


// Deliberate internal fault injection: these invariants defend against stale or
// inconsistent work at the dispatch boundary. No production state is modified.
register('fault injection: lost preflight evidence cancels the reserved wake',async p=>{
 await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'35',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h});await click(p,'power');
 await p.evaluate(()=>{const wake=card.wakeRequests.get('media_player.audit_a');wake.preflightApproved=true;card.advanceStandbyWake(wake)});assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Misura di potenza cambiata'));
});
register('fault injection: saturation at dispatch cancels the reserved wake',async p=>{
 await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');h.states['media_player.audit_a'].last_changed=new Date(Date.now()-20000).toISOString();h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'0',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h});await click(p,'power');
 await p.evaluate(()=>{card.pendingCommands.add({});card.pendingCommands.add({})});await p.clock.runFor(16000);assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Comandi in attesa'));
});
register('fault injection: obsolete source generation does not show stale completion feedback',async p=>{
 await click(p,'app:0');const unchanged=await p.evaluate(()=>{const c=card.sourceConfirmation;const original=card.shadowRoot.querySelector('.feedback').textContent;card.generation++;card.finishSourceConfirmation(c,'Obsolete completion');return card.sourceConfirmation===null&&card.shadowRoot.querySelector('.feedback').textContent===original});assert(unchanged);
});
register('fault injection: final call boundary rejects an obsolete or saturated wake reservation',async p=>{
 await p.clock.install();await p.evaluate(()=>{card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};h.states['sensor.audit_power']={state:'30',attributes:{unit_of_measurement:'W'},last_changed:new Date().toISOString()};card.hass=h});await click(p,'power');
 await p.evaluate(async()=>{const wake=card.wakeRequests.get('media_player.audit_a');await card.call('script','turn_on',{entity_id:'script.wrong'},wake.target,wake)});assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);assert.equal((await calls(p)).length,0);
 await click(p,'power');await p.evaluate(async()=>{const wake=card.wakeRequests.get('media_player.audit_a');card.pendingCommands.add({});card.pendingCommands.add({});await card.call('script','turn_on',{entity_id:wake.script},wake.target,wake)});assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);
});
register('fault injection: a timeout from an older generation cannot interrupt a current hold',async p=>{
 await p.clock.install();await p.evaluate(()=>behavior='pending');await click(p,'key:UP');await p.clock.runFor(11000);await p.evaluate(()=>card.generation++);
 const b=await action(p,'volume:up').boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.clock.runFor(1500);assert(await p.evaluate(()=>Boolean(card.hold)));assert(!(await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('ritardo'));await p.mouse.up();await p.evaluate(()=>deferred.forEach(x=>x.resolve()));
});


register('Web Locks rejection cancels wake without a fallback IR request',async p=>{
 await p.evaluate(()=>{Object.defineProperty(navigator,'locks',{configurable:true,value:{request(){return Promise.reject(new Error('Synthetic lock unavailable'))}}});card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});const h=makeHass('off');h.states['script.audit_wake']={state:'off',attributes:{}};card.hass=h});await click(p,'power');assert.equal((await calls(p)).length,0);assert.equal(await p.evaluate(()=>card.wakeRequests.size),0);assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Coordinamento accensione non disponibile'));
});
register('navigation exception retains the card and displays a controlled message',async p=>{
 await p.evaluate(()=>{history.pushState=()=>{throw new DOMException('Synthetic refused navigation','SecurityError')}});await click(p,'back');assert((await p.evaluate(()=>card.shadowRoot.querySelector('.feedback').textContent)).includes('Pagina di ritorno non disponibile'));assert.equal((await calls(p)).length,0);await click(p,'key:UP');assert.equal((await calls(p)).length,1);
});
register('unsupported pointer capture retains simple click without starting a hold',async p=>{
 await p.evaluate(()=>{const b=card.shadowRoot.querySelector('[data-action="volume:down"]');b.setPointerCapture=()=>{throw new Error('Synthetic capture failure')}});await click(p,'volume:down');assert.deepEqual((await calls(p)).map(x=>x.service),['volume_down']);assert.equal(await p.evaluate(()=>Boolean(card.hold)),false);
});

register('a changed low power reading restarts the server-compatible standby dwell',async p=>{
 await p.clock.install();
 await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake',power_on_sensor:'sensor.audit_power'});
  const h=makeHass('off');
  const now=new Date().toISOString();
  h.states['media_player.audit_a'].last_changed=new Date(Date.now()-20000).toISOString();
  h.states['script.audit_wake']={state:'off',attributes:{}};
  h.states['sensor.audit_power']={state:'2',attributes:{unit_of_measurement:'W'},last_changed:now,last_reported:now};
  card.hass=h;
 });
 await click(p,'power');
 await p.clock.runFor(5000);
 await p.evaluate(()=>{
  const h=card._hass;
  const now=new Date().toISOString();
  card.hass={...h,states:{...h.states,'sensor.audit_power':{...h.states['sensor.audit_power'],state:'0',last_changed:now,last_reported:now}}};
 });
 await p.clock.runFor(11000);
 assert.equal((await calls(p)).length,0,'IR must wait 15 seconds after the latest power change');
 await p.clock.runFor(4000);
 assert.equal((await calls(p)).length,1);
});

register('a foreground retry retires an expired reservation even if the timer was suspended',async p=>{
 await p.clock.install();
 await p.evaluate(()=>{
  card.setConfig({entity:'media_player.audit_a',power_on_script:'script.audit_wake'});
  const h=makeHass('off');
  h.states['script.audit_wake']={state:'off',attributes:{}};
  card.hass=h;
 });
 await click(p,'power');
 await click(p,'power');
 assert.equal((await calls(p)).length,1);
 const time=await p.evaluate(()=>Date.now());
 await p.clock.setSystemTime(time+92000);
 await click(p,'power');
 assert.equal((await calls(p)).length,2);
});

runBrowserTests(tests, setup);
