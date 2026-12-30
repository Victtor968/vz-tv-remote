const { chromium, webkit, devices } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

const source = path.join(__dirname, '..', 'vz-tv-remote.js');
const profiles = {
  chromium: ['Pixel 7', 'Galaxy S9+'],
  webkit: ['iPhone SE', 'iPhone 13', 'iPhone 15', 'iPad Mini']
};
const name = process.env.AUDIT_BROWSER || 'chromium';
if (!profiles[name]) throw new Error('Mobile emulation requires Chromium or WebKit');

async function verifyProfile(browser, profile) {
  const context = await browser.newContext({ ...devices[profile], offline: true, serviceWorkers: 'block' });
  try {
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}ha-icon{width:24px;height:24px}</style>');
    await page.addScriptTag({ path: source });
    await page.evaluate(() => {
      window.calls=[];
      window.makeHass=(state='on',source='HDMI 1')=>({connected:true,states:{
        'media_player.audit_tv':{state,attributes:{friendly_name:'Synthetic TV',source,source_list:['Netflix','HDMI 1'],volume_level:.4,is_volume_muted:false,supported_features:65535}},
        'script.audit_wake':{state:'off',attributes:{}}
      },callService(domain,service,data){calls.push({domain,service,data});return Promise.resolve()}});
      window.card=document.createElement('vz-tv-remote-v2');document.body.appendChild(card);
      card.setConfig({entity:'media_player.audit_tv',power_on_script:'script.audit_wake'});card.hass=makeHass();
    });
    const geometry=await page.locator('vz-tv-remote-v2').evaluate(el=>{
      const main=el.shadowRoot.querySelector('main');const card=el.shadowRoot.querySelector('ha-card');
      const box=card.getBoundingClientRect();const controls=[...main.querySelectorAll('button')];
      return {viewport:innerWidth,mainWidth:main.clientWidth,scrollWidth:main.scrollWidth,
        controlsInside:controls.every(button=>{const b=button.getBoundingClientRect();return b.left>=box.left-1&&b.right<=box.right+1&&b.width>0&&b.height>0})};
    });
    assert(geometry.scrollWidth<=geometry.mainWidth+1,'horizontal overflow');assert(geometry.controlsInside,'control outside card');
    const action=id=>page.locator('vz-tv-remote-v2').locator(`button[data-action="${id}"]`).first();
    await action('volume:up').tap();await action('app:0').tap();
    await page.evaluate(()=>card.hass=makeHass('on','Netflix'));
    await page.waitForFunction(()=>card.sourceConfirmation===null);
    await page.evaluate(()=>card.hass=makeHass('off'));
    await action('power').tap();await action('power').tap();
    const sent=await page.evaluate(()=>calls);
    assert.deepEqual(sent.map(x=>[x.domain,x.service,x.data.entity_id]),[
      ['media_player','volume_up','media_player.audit_tv'],['media_player','select_source','media_player.audit_tv'],['script','turn_on','script.audit_wake']]);
    return geometry;
  } finally { await context.close(); }
}

(async()=>{
  let browser;let passed=0,failed=0;
  try {
    browser=name==='chromium'?await chromium.launch({headless:true,chromiumSandbox:true,args:['--disable-background-networking','--disable-sync']}):await webkit.launch({headless:true});
    for (const profile of profiles[name]) {
      try {const geometry=await verifyProfile(browser,profile);console.log('PASS',profile,geometry.viewport,'px');passed++;}
      catch(error){console.log('FAIL',profile,error.name,String(error.message).split('\n')[0]);failed++;}
    }
  } catch(error){console.log('BROWSER_BLOCKED',error.name);failed++;}
  finally {if(browser)await browser.close();}
  console.log('MOBILE_TOTAL',JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
})();
