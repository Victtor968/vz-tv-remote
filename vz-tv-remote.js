const APPS = ['Netflix', 'Prime Video', 'Disney+', 'DAZN'];
const TV_INPUT_NAMES = new Set(['tv', 'live tv', 'livetv', 'canali tv', 'tv in diretta', 'antenna', 'antena', 'cable', 'cavo', 'satellite', 'tuner', 'tv en direct', 'tv ao vivo', 'fernsehen']);
const INPUT_PORT_NAME = /^(?:hdmi|av|usb|component|composite|dvi|vga|scart)(?:\s*[-:]?\s*\d+)?(?:\s*\([^)]*\))?$/i;
const SOUND = {
  tv_speaker: 'Altoparlanti TV', tv_external_speaker: 'TV + ottico',
  tv_speaker_headphone: 'TV + cuffie', external_optical: 'Ottico',
  external_arc: 'HDMI ARC', external_speaker: 'Altoparlante esterno', lineout: 'Line out', headphone: 'Cuffie', bt_soundbar: 'Bluetooth'
};
const MEDIA = {rewind:'rewind', play:'play', pause:'pause', stop:'stop', forward:'fastForward'};
const icon = name => `<ha-icon icon="mdi:${name}"></ha-icon>`;
const button = (action, label, content, cls = '') => `<button type="button" class="${cls}" data-action="${action}" aria-label="${label}" title="${label}">${content}</button>`;
const key = (name, label, glyph, cls) => button(`key:${name}`, label, glyph ? icon(glyph) : label, cls);
const media = (name, label, glyph) => button(`media:${name}`, label, icon(glyph), name === 'record' ? 'record' : '');
const appContent = [icon('netflix'), '<span class="prime">prime<br>video</span>', '<span class="disney">Disney+</span>', '<span class="dazn">DA<br>ZN</span>'];
const appButtons = () => APPS.map((name,i) => button(`app:${i}`, name, appContent[i], `app app-${i}`)).join('');
const tabs = [['remote','remote-tv','Telecomando'],['apps','apps','App'],['sources','import','Sorgente'],['info','information-outline','Info']];

// HA MediaPlayerEntityFeature flags used by the media-player actions.
// webOS may expose fewer flags depending on the active sound output.
const FEATURES = { VOLUME_SET: 4, VOLUME_MUTE: 8, TURN_ON: 128, TURN_OFF: 256, VOLUME_STEP: 1024, SELECT_SOURCE: 2048 };
const ACTIVE_STATES = new Set(['on', 'idle', 'playing', 'paused', 'buffering']);
const OFF_STATES = new Set(['off', 'standby']);
// Manual actions may overlap up to two requests. Held volume uses one in flight.
const MAX_PENDING_COMMANDS = 2;
const HOLD_REPEAT_MS = 150;
const COMMAND_TIMEOUT_MS = 12000;
const WAKE_CONFIRM_TIMEOUT_MS = 90000;
const STANDBY_TIMEOUT_MS = 60000;
const SOURCE_CONFIRM_TIMEOUT_MS = 45000;
const SENSOR_MAX_AGE_SECONDS = 120;
const CLOCK_SKEW_MS = 5000;
const ALLOWED_ACTIONS = {
  media_player: new Set(['turn_on', 'turn_off', 'volume_up', 'volume_down', 'select_source']),
  webostv: new Set(['button', 'command', 'select_sound_output']),
  script: new Set(['turn_on'])
};
const SOURCE_WAIT_MESSAGE = 'Apertura richiesta. Attendo la conferma della sorgente.';
const SOURCE_PENDING_MESSAGE = 'Selezione già richiesta. Attendo la conferma.';
const ELEMENT_TYPE = 'vz-tv-remote-v2';
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isEntityId = value => typeof value === 'string' && /^media_player\.[a-z0-9_]+$/.test(value);
const isScriptId = value => typeof value === 'string' && /^script\.[a-z0-9_]+$/.test(value);
const isSensorId = value => typeof value === 'string' && /^sensor\.[a-z0-9_]+$/.test(value);
const isLocalPath = value => typeof value === 'string' && /^\/(?![\/\\])[^\\\s]*$/.test(value);
const strings = values => Array.isArray(values) ? [...new Set(values.filter(isText))] : [];
// The document-level registry also protects independently mounted card instances.
const wakeReservations = new Map();
const pendingPowerReads = new Set();
const wakeKeys = (target, script) => script ? [target, script] : [target];
const findWake = (target, script) => wakeKeys(target, script).map(key => wakeReservations.get(key)).find(Boolean);
const reserveWake = wake => {
  for (const key of wakeKeys(wake.target, wake.script)) wakeReservations.set(key, wake);
};
const releaseWake = wake => {
  for (const key of wakeKeys(wake.target, wake.script)) {
    if (wakeReservations.get(key) === wake) wakeReservations.delete(key);
  }
  wake.releaseLock?.();
};

// A report timestamp is preferable to a change timestamp; only use the latter
// where HA's frontend does not expose a report or update timestamp.
const timestamp = (value, now) => {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time <= now + CLOCK_SKEW_MS ? Math.min(time, now) : NaN;
};
/** @typedef {{state?: string, attributes?: {unit_of_measurement?:string, restored?:boolean}, last_changed?:string, last_updated?:string, last_reported?:string, entity_id?:string}} PowerState */
/** @param {PowerState|undefined} sensor @param {number} threshold */
const lowPower = (sensor, threshold) => {
  const value = typeof sensor?.state === 'string' && /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(sensor.state.trim())
    ? Number(sensor.state) : NaN;
  return sensor?.attributes?.unit_of_measurement === 'W' && sensor.attributes.restored !== true &&
    Number.isFinite(value) && value < threshold;
};
/** @param {PowerState|undefined} sensor @param {number} threshold @param {number} now @param {number} maxAgeMs */
const freshPowerReading = (sensor, threshold, now, maxAgeMs) => {
  const reported = timestamp(sensor?.last_reported ?? sensor?.last_updated ?? sensor?.last_changed, now);
  const changed = timestamp(sensor?.last_changed, now);
  if (!lowPower(sensor, threshold) ||
      !Number.isFinite(reported) || now - reported > maxAgeMs || !Number.isFinite(changed) || changed > reported) return null;
  return {changed, reported};
};
const setText = (element, value) => {
  if (element && element.textContent !== value) element.textContent = value;
};
const setAttribute = (element, name, value) => {
  if (element && element.getAttribute(name) !== value) element.setAttribute(name, value);
};

/**
 * @typedef {object} RemoteConfig
 * @property {string} entity
 * @property {string} [name]
 * @property {string} [power_on_script]
 * @property {string} [power_on_sensor]
 * @property {number} [power_on_standby_watts]
 * @property {number} [power_on_standby_seconds]
 * @property {number} [power_on_sensor_max_age_seconds]
 * @property {string} [back_path]
 * @property {Record<string,string>} [app_sources]
 * @property {string[]} [input_sources]
 * @property {string[]} [sound_outputs]
 * @property {string} [channel_list_button]
 * @property {string} [record_button]
 * @property {string} [record_command]
 * @property {unknown} [channels]
 */
/** @typedef {{entity_id?:string, button?:string, command?:string, source?:string, sound_output?:string}} ActionData */

/**
 * Register this file as a JavaScript module resource in Home Assistant.
 * Card YAML:
 *   type: custom:vz-tv-remote-v2
 *   entity: media_player.webos_tv
 *
 * Optional configuration:
 *   name: user-visible title (defaults to the entity name)
 *   power_on_script: optional HA script that wakes a TV via IR or another method
 *   power_on_sensor: optional power sensor in W used to confirm standby before IR
 *   power_on_standby_watts: exclusive standby threshold (default 15 W)
 *   power_on_standby_seconds: continuous standby duration (default 15 s)
 *   power_on_sensor_max_age_seconds: maximum HA power report age (default 120 s)
 *   back_path: local dashboard path (default: existing Home 2.0 route)
 *   channels: optional channel pad configuration
 *   app_sources: mapping from favorite labels to installed source names
 *   input_sources: additional exact source names for renamed TV inputs
 *   sound_outputs: list of output identifiers supported by this TV
 *   channel_list_button: alternative channel key (default LIST)
 *   record_button: alternative recording key (default RECORD)
 *   record_command: model-specific endpoint instead of the recording key
 *
 * The LG webOS integration is required. Browser Mod and card-channel-pad
 * are optional; the numeric keypad and TV list key provide local fallbacks.
 * Power-on uses the configured script when present; otherwise it requires a
 * configured HA/webOS wake trigger on supported TVs. The script must implement
 * an idempotent on intent and address the configured TV.
 * Audio modes, remote keys and recording support vary by model/firmware.
 * A full page reload is required after replacing the module in an already
 * loaded dashboard, because a registered custom element cannot be redefined.
 */
class VzTvRemote extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode:'open'});
    this.page = 'remote';
    this.pendingCommands = new Set();
    this.wakeRequests = new Map();
    this.sourceConfirmation = null;
    this.sourceFeedback = '';
    this.commandFeedback = '';
    this.commandSequence = 0;
    this.generation = 0;
    this._preview = false;
    this.onWindowBlur = () => this.endHold(true);
    this.onPageHide = () => {
      this.endHold(true);
      this.cancelWaitingWakes('Accensione annullata. Nessun comando IR inviato.');
    };
    this.onVisibility = () => { if (document.hidden) this.onPageHide(); };
    this.shadowRoot.addEventListener('click', event => this.handleClick(event));
    this.shadowRoot.addEventListener('pointerdown', event => this.startHold(event));
    this.shadowRoot.addEventListener('pointerup', event => this.finishPointer(event, false));
    for (const type of ['pointercancel', 'lostpointercapture']) {
      this.shadowRoot.addEventListener(type, event => this.finishPointer(event, true));
    }
  }

  connectedCallback() {
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('pagehide', this.onPageHide);
    document.addEventListener('visibilitychange', this.onVisibility);
    for (const wake of this.wakeRequests.values()) this.scheduleWakeTimeout(wake);
    if (this.page === 'info' && !this.preview) this.mountNative();
    this.update();
  }

  disconnectedCallback() {
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('pagehide', this.onPageHide);
    document.removeEventListener('visibilitychange', this.onVisibility);
    // Sent commands retain their bounded reservation even after this card is removed.
    this.invalidateInteraction();
  }

  /** @param {RemoteConfig} config */
  setConfig(config) {
    if (!isEntityId(config?.entity)) throw new Error('È necessaria una singola entità media_player webOS.');
    if (config.power_on_script !== undefined && !isScriptId(config.power_on_script)) {
      throw new Error('power_on_script deve essere una singola entità script.');
    }
    if (config.power_on_sensor !== undefined && (!config.power_on_script || !isSensorId(config.power_on_sensor))) {
      throw new Error('power_on_sensor richiede uno script e una singola entità sensor.');
    }
    for (const [option, max] of [['power_on_standby_watts', 100], ['power_on_standby_seconds', 60], ['power_on_sensor_max_age_seconds', 600]]) {
      const value = config[option];
      if (value !== undefined && (!config.power_on_sensor || typeof value !== 'number' ||
          !Number.isFinite(value) || value <= 0 || value > max)) {
        throw new Error('Opzione non valida: ' + option);
      }
    }
    if (config.power_on_sensor && (config.power_on_sensor_max_age_seconds ?? SENSOR_MAX_AGE_SECONDS) < (config.power_on_standby_seconds ?? 15)) {
      throw new Error('La validità della misura deve coprire il tempo di standby.');
    }
    for (const option of ['name', 'channel_list_button', 'record_button', 'record_command']) {
      if (config[option] !== undefined && !isText(config[option])) {
        throw new Error('Opzione non valida: ' + option);
      }
    }
    if (config.back_path !== undefined && !isLocalPath(config.back_path)) {
      throw new Error('back_path deve essere un percorso locale del dashboard.');
    }
    if (config.sound_outputs !== undefined && (!Array.isArray(config.sound_outputs) || !config.sound_outputs.every(isText))) {
      throw new Error('sound_outputs deve essere una lista di nomi di uscita audio.');
    }
    if (config.app_sources !== undefined && (
      !config.app_sources || typeof config.app_sources !== 'object' ||
      Array.isArray(config.app_sources) || !Object.values(config.app_sources).every(isText)
    )) {
      throw new Error('app_sources deve associare le app ai nomi delle sorgenti.');
    }
    if (config.input_sources !== undefined && (!Array.isArray(config.input_sources) || !config.input_sources.every(isText))) {
      throw new Error('input_sources deve essere una lista di nomi di ingresso.');
    }

    this.invalidateInteraction();
    this.config = {
      ...config,
      power_on_standby_watts: config.power_on_standby_watts ?? 15,
      power_on_standby_seconds: config.power_on_standby_seconds ?? 15,
      power_on_sensor_max_age_seconds: config.power_on_sensor_max_age_seconds ?? SENSOR_MAX_AGE_SECONDS,
      app_sources: {...config.app_sources},
      input_sources: strings(config.input_sources),
      sound_outputs: config.sound_outputs === undefined ? undefined : strings(config.sound_outputs)
    };
    this.render();
    if (!this.preview && this.wakeRequests.has(this.config.entity)) {
      this.feedback('Accensione richiesta. Attendo la conferma del televisore.');
    }
  }

  set hass(hass) {
    const previousHass = this._hass;
    const previousState = this.state;
    const previouslyConnected = this._hass?.connected !== false;
    const previouslyAvailable = this.active || this.poweredOff;
    this._hass = hass;
    if (this.connected) {
      for (const wake of this.wakeRequests.values()) {
        if (ACTIVE_STATES.has(hass.states?.[wake.target]?.state)) this.finishWake(wake, '');
      }
      const sharedWake = findWake(this.config?.entity);
      if (sharedWake && this.active) sharedWake.owner.finishWake(sharedWake, '');
    }
    if ((previouslyConnected && hass?.connected === false) ||
        (previouslyAvailable && !this.active && !this.poweredOff)) {
      this.invalidateInteraction();
    } else if (this.hold && !this.canContinueHold(this.hold)) {
      this.endHold(true);
    }
    const sourceConfirmation = this.sourceConfirmation;
    if (sourceConfirmation && this.connected && this.active && this.attrs.source === sourceConfirmation.source) {
      this.finishSourceConfirmation(sourceConfirmation, '');
    }
    const waiting = this.wakeRequests.get(this.config?.entity);
    if (waiting?.phase === 'standby') this.advanceStandbyWake(waiting);
    const relevantChanged = !previousHass || previousState !== this.state ||
      previousHass.connected !== hass?.connected || previousHass.services !== hass?.services ||
      previousHass.states?.[this.config?.power_on_script] !== hass?.states?.[this.config?.power_on_script];
    if (relevantChanged || this.page === 'info') this.update();
  }

  set preview(value) {
    const preview = Boolean(value);
    if (this._preview === preview) return;
    this._preview = preview;
    this.invalidateInteraction();
    if (!preview && this.wakeRequests.has(this.config?.entity)) {
      this.feedback('Accensione richiesta. Attendo la conferma del televisore.');
    }
    if (this.page === 'info') this.renderPage();
    else this.update();
  }

  get preview() { return this._preview; }
  get state() { return this._hass?.states?.[this.config?.entity]; }
  get attrs() { return this.state?.attributes || {}; }
  get connected() { return Boolean(this._hass) && this._hass.connected !== false; }
  get active() { return this.connected && ACTIVE_STATES.has(this.state?.state); }
  get poweredOff() { return this.connected && OFF_STATES.has(this.state?.state); }
  get sourceList() { return strings(this.attrs.source_list); }

  isInputSource(value) {
    const name = value.trim().toLowerCase();
    return this.config?.input_sources?.includes(value) || TV_INPUT_NAMES.has(name) || INPUT_PORT_NAME.test(name);
  }

  get soundOutputs() {
    const configured = this.config?.sound_outputs;
    const advertised = Array.isArray(this.attrs.sound_output_list) ? strings(this.attrs.sound_output_list) : undefined;
    if (configured !== undefined) return advertised ? configured.filter(value => advertised.includes(value)) : configured;
    if (advertised) return advertised;
    const current = this.attrs.sound_output;
    return strings([...Object.keys(SOUND), current]);
  }

  getCardSize() { return 9; }
  getGridOptions() { return {columns: 12, rows: 'auto'}; }

  supports(feature) {
    const advertised = this.attrs.supported_features;
    return !Number.isInteger(advertised) || (advertised & feature) !== 0;
  }

  favoriteSource(index) {
    const name = APPS[index];
    return this.config?.app_sources?.[name] || name;
  }

  clearVolume() {
    clearTimeout(this.volumeTimer);
    this.volumeTimer = undefined;
    this.showVolume = false;
  }

  invalidateInteraction() {
    this.endHold(true);
    this.clearVolume();
    this.generation++;
    this.commandSequence++;
    this.cancelWaitingWakes();
    this.cancelSourceConfirmation();
    this.sourceFeedback = '';
    for (const request of this.pendingCommands) clearTimeout(request.timer);
    this.feedback('');
  }

  render() {
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card><main>
      <header>${button('back','Indietro',icon('chevron-left'),'back')}<div class="tv-icon">${icon('television')}</div><div class="identity"><strong data-name>TV</strong><span class="status"><i></i><span data-state>Stato TV</span></span></div>${button('power','Accendi o spegni TV',icon('power'),'power')}</header>
      <div class="feedback" role="status" hidden></div>
      <nav aria-label="Sezioni telecomando">${tabs.map(([id,glyph,label])=>button(`tab:${id}`,label,`${icon(glyph)}<span>${label}</span>`,'tab')).join('')}</nav>
      <section class="panel" data-panel></section>
      </main></ha-card>`;
    this.renderPage();
    this.renderFeedback();
  }
  renderPage() {
    this.endHold(true);
    this.clearVolume();
    const panel = this.shadowRoot.querySelector('[data-panel]');
    if (!panel) return;
    for (const tab of this.shadowRoot.querySelectorAll('.tab')) tab.setAttribute('aria-pressed',String(tab.dataset.action === `tab:${['keypad','sound'].includes(this.page)?'remote':this.page}`));
    if (this.page === 'remote') panel.innerHTML = `
      <div class="row four">${button('channels','Lista canali',icon('format-list-numbered'))}${button('tab:keypad','Tastiera numerica','123')}${key('MENU','Impostazioni','cog')}${button('tab:sources','Sorgenti',icon('import'))}</div>
      <div class="navigation"><div class="side">${button('tab:sound','Uscita audio',icon('speaker'))}${key('BACK','Indietro','undo-variant')}</div>
      <div class="dpad">${key('UP','Su','chevron-up','up')}${key('LEFT','Sinistra','chevron-left','left')}${button('key:ENTER','OK','OK','ok')}${key('RIGHT','Destra','chevron-right','right')}${key('DOWN','Giù','chevron-down','down')}</div>
      <div class="side">${key('HOME','Home','home')}${button('key:EXIT','Esci','EXIT')}</div></div>
      <div class="row four apps">${appButtons()}</div>
      <div class="rockers"><div class="rocker">${button('volume:up','Alza volume',icon('plus'))}<span data-volume-text>${icon('volume-high')}</span>${button('volume:down','Abbassa volume',icon('minus'))}</div>
      <div class="middle">${key('MUTE','Mute','volume-mute','mute')}${key('INFO','Informazioni TV','information-variant')}${media('record','Registra','record')}</div>
      <div class="rocker">${key('CHANNELUP','Canale successivo','chevron-up')}<span>P</span>${key('CHANNELDOWN','Canale precedente','chevron-down')}</div></div>
      <div class="row five">${media('rewind','Indietro veloce','skip-backward')}${media('play','Riproduci','play')}${media('pause','Pausa','pause')}${media('stop','Stop','stop')}${media('forward','Avanti veloce','skip-forward')}</div>`;
    else if (this.page === 'keypad') panel.innerHTML = `<div class="section-title">Tastiera numerica ${button('tab:remote','Torna al telecomando',icon('close'))}</div><div class="keypad">${['1','2','3','4','5','6','7','8','9','BACK','0','ENTER'].map(n=>n==='BACK'?key(n,'Indietro','undo-variant'):n==='ENTER'?button('key:ENTER','OK','OK'):key(n,n)).join('')}</div>`;
    else if (this.page === 'sound') panel.innerHTML = `<div class="section-title">Uscita audio ${button('tab:remote','Torna al telecomando',icon('close'))}</div><div class="options" data-options></div><div class="sound-note" data-sound-note hidden>Le uscite audio dipendono dal modello TV.</div>`;
    else if (this.page === 'apps') panel.innerHTML = `<div class="section-title">Preferite</div><div class="row four apps">${appButtons()}</div><div class="section-title">App disponibili</div><div class="options" data-options></div>`;
    else if (this.page === 'sources') panel.innerHTML = `<div class="section-title">Sorgenti disponibili</div><div class="options" data-options></div>`;
    else if (this.page === 'info') {
      panel.innerHTML = `<div class="section-title">Informazioni TV</div><div class="details"><span>Stato</span><strong data-info-state></strong><span>Sorgente</span><strong data-info-source></strong><span>Uscita audio</span><strong data-info-sound></strong></div><div class="row two">${key('INFO','Info sul TV','information-outline')}${button('tab:sound','Uscita audio',icon('speaker'))}</div><div class="native" data-native></div>`;
      if (!this.preview) this.mountNative();
    }
    this.update();
  }
  async mountNative() {
    const host = this.shadowRoot.querySelector('[data-native]');
    if (!host?.isConnected || host.firstElementChild || this.preview || host.dataset.loading) return;
    host.dataset.loading = 'true';
    const entity = this.config.entity;
    const stillCurrent = () => host.isConnected && this.config?.entity === entity &&
      !this.preview && this.shadowRoot.querySelector('[data-native]') === host;
    try {
      const helpers = await window.loadCardHelpers();
      if (!stillCurrent()) return;
      const card = helpers.createCardElement({type:'media-control', entity});
      card.hass = this._hass;
      host.replaceChildren(card);
      host.inert = !this.active && (!this.poweredOff || Boolean(this.config.power_on_script));
    } catch {
      if (stillCurrent()) setText(host, 'Controllo multimediale non disponibile.');
    } finally {
      delete host.dataset.loading;
    }
  }

  updateOptions() {
    const options = this.shadowRoot.querySelector('[data-options]');
    if (!options) return;

    const sound = this.page === 'sound';
    const inputs = this.page === 'sources';
    const values = sound
      ? this.soundOutputs.map(value => [value, Object.hasOwn(SOUND, value) ? SOUND[value] : value])
      : this.sourceList.filter(value => this.isInputSource(value) === inputs).map(value => [value, value]);
    const current = sound ? this.attrs.sound_output : this.attrs.source;
    const emptyMessage = sound ? 'Nessuna uscita audio configurata.'
      : this.sourceList.length ? (inputs ? 'Nessun ingresso TV riconosciuto. Configura input_sources per gli ingressi rinominati.' : 'Nessuna app disponibile.')
        : 'Accendi il televisore per visualizzare le sorgenti disponibili.';
    const signature = JSON.stringify([values, emptyMessage]);

    // Reconcile only the list shape. Selection updates must not steal keyboard focus.
    if (options.dataset.signature !== signature) {
      options.dataset.signature = signature;
      const focused = this.shadowRoot.activeElement;
      const existing = new Map([...options.querySelectorAll('button[data-value]')].map(b => [b.dataset.value, b]));
      if (values.length) {
        const nodes = values.map(([value, label]) => {
          const b = existing.get(value) || document.createElement('button');
          b.type = 'button';
          b.dataset.action = sound ? 'sound' : 'source';
          b.dataset.value = value;
          setText(b, label);
          setAttribute(b, 'aria-label', label);
          return b;
        });
        options.replaceChildren(...nodes);
        if (nodes.includes(focused)) focused.focus({preventScroll: true});
      } else {
        setText(options, emptyMessage);
      }
    }
    for (const b of options.querySelectorAll('button[data-value]')) {
      setAttribute(b, 'aria-pressed', String(b.dataset.value === current));
    }
  }

  update() {
    if (!this.config || !this.shadowRoot.querySelector('[data-state]')) return;

    const label = this.active ? 'Online' : this.poweredOff ? 'Spenta' : 'Non disponibile';
    const name = this.config.name || this.attrs.friendly_name || this.config.entity;
    setText(this.shadowRoot.querySelector('[data-name]'), String(name));
    setText(this.shadowRoot.querySelector('[data-state]'), label);
    this.shadowRoot.querySelector('.status').classList.toggle('online', this.active);
    setAttribute(this.shadowRoot.querySelector('.power'), 'aria-pressed', String(this.active));
    setAttribute(this.shadowRoot.querySelector('.mute'), 'aria-pressed', String(this.attrs.is_volume_muted === true));

    const volume = this.shadowRoot.querySelector('[data-volume-text]');
    if (volume) {
      const pct = this.attrs.volume_level;
      const known = typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 1;
      const text = known ? String(Math.round(pct * 100)) + '%' : '';
      const mode = this.showVolume && this.active && known ? text : 'icon';
      setAttribute(volume, 'title', known ? 'Volume ' + text : 'Volume');
      if (volume.dataset.mode !== mode) {
        volume.dataset.mode = mode;
        if (mode === 'icon') volume.innerHTML = icon('volume-high');
        else setText(volume, mode);
      }
    }

    this.updateOptions();
    const soundNote = this.shadowRoot.querySelector('[data-sound-note]');
    if (soundNote) soundNote.hidden = this.config.sound_outputs !== undefined || Array.isArray(this.attrs.sound_output_list);
    const sound = this.attrs.sound_output;
    for (const [selector, value] of [
      ['[data-info-state]', label],
      ['[data-info-source]', this.attrs.source || '—'],
      ['[data-info-sound]', (Object.hasOwn(SOUND, sound) ? SOUND[sound] : sound) || '—']
    ]) setText(this.shadowRoot.querySelector(selector), String(value));

    const nativeHost = this.shadowRoot.querySelector('[data-native]');
    if (nativeHost) {
      nativeHost.inert = this.preview || (!this.active && (!this.poweredOff || Boolean(this.config.power_on_script)));
      const native = nativeHost.firstElementChild;
      if (native) native.hass = this._hass;
    }

    this.updateControlHints();
  }

  interactionProblem(target = this.config?.entity, wake = false) {
    if (this.preview) return 'Comandi disattivati in anteprima.';
    if (!this.isConnected || !isEntityId(target) || target !== this.config?.entity) return 'Destinatario non valido.';
    if (!this.connected || typeof this._hass.callService !== 'function') return 'Home Assistant non connesso.';
    if (wake ? !this.poweredOff : !this.active) return 'Televisore non disponibile per questo comando.';
    return '';
  }

  isWakeAction(domain, service) {
    return service === 'turn_on' && (domain === 'media_player' || domain === 'script');
  }

  /** @param {string} domain @param {string} service @param {ActionData} data */
  commandProblem(domain, service, data, target = this.config?.entity, reservation = null) {
    if (!Object.hasOwn(ALLOWED_ACTIONS, domain) || !ALLOWED_ACTIONS[domain].has(service)) return 'Comando non consentito.';
    if (!data || typeof data !== 'object' || Array.isArray(data)) return 'Dati del comando non validi.';
    const payloadKey = {button: 'button', command: 'command', select_sound_output: 'sound_output', select_source: 'source'}[service];
    if (payloadKey && !isText(data[payloadKey])) return 'Dati del comando non validi.';
    if (Object.keys(data).some(key => key !== (domain === 'script' ? 'entity_id' : payloadKey))) return 'Dati del comando non validi.';
    const wake = this.isWakeAction(domain, service);
    const problem = this.interactionProblem(target, wake);
    if (problem) return problem;

    const script = domain === 'script' ? data.entity_id : this.config.power_on_script;
    let existing = findWake(target, script);
    if (wake && document.hidden) return 'Comandi disattivati quando la pagina è nascosta.';
    if (wake && existing && existing !== reservation && existing.deadline <= Date.now()) {
      existing.owner.scheduleWakeTimeout(existing);
      existing = findWake(target, script);
    }
    if (wake && existing && existing !== reservation) {
      return existing.phase === 'standby'
        ? 'Accensione già richiesta. Attendo lo standby stabile.'
        : 'Accensione già richiesta. Attendo la conferma del televisore.';
    }
    if (domain === 'script') {
      if (!wake || !isScriptId(data.entity_id) || data.entity_id !== this.config.power_on_script) {
        return 'Script di accensione non valido.';
      }
      const scriptState = this._hass.states?.[data.entity_id];
      if (scriptState?.state === 'on') return 'Script di accensione già in esecuzione.';
      if (scriptState?.state !== 'off') return 'Script di accensione non disponibile.';
    }
    if (wake && domain === 'media_player' && this.config.power_on_script) return 'Usa lo script di accensione configurato.';
    const services = this._hass.services;
    if (services && !Object.hasOwn(services[domain] || {}, service)) return 'Servizio non disponibile: ' + domain + '.' + service;

    if (domain === 'media_player') {
      const feature = {
        turn_on: FEATURES.TURN_ON,
        turn_off: FEATURES.TURN_OFF,
        volume_up: FEATURES.VOLUME_STEP | FEATURES.VOLUME_SET,
        volume_down: FEATURES.VOLUME_STEP | FEATURES.VOLUME_SET,
        select_source: FEATURES.SELECT_SOURCE
      }[service];
      if (feature && !this.supports(feature)) return 'Comando non supportato dall’entità.';
      if (service === 'select_source' && !this.sourceList.includes(data.source)) return 'Sorgente non disponibile sul televisore.';
      if (service === 'select_source' && this.sourceConfirmation?.target === target &&
          this.sourceConfirmation.source === data.source) return SOURCE_PENDING_MESSAGE;
    }

    if (domain === 'webostv' && service === 'button' && data.button === 'MUTE' && !this.supports(FEATURES.VOLUME_MUTE)) {
      return 'Uscita audio senza controllo mute.';
    }
    if (domain === 'webostv' && service === 'select_sound_output' && !this.soundOutputs.includes(data.sound_output)) {
      return 'Uscita audio non configurata o non disponibile.';
    }
    return '';
  }

  actionCommand(button) {
    const [type, arg] = button.dataset.action.split(':');
    switch (type) {
      case 'power':
        return this.active
          ? ['media_player', 'turn_off', {}]
          : this.config.power_on_script
            ? ['script', 'turn_on', {entity_id: this.config.power_on_script}]
            : ['media_player', 'turn_on', {}];
      case 'key':
        return ['webostv', 'button', {button: arg}];
      case 'volume':
        return ['media_player', 'volume_' + arg, {}];
      case 'media':
        if (arg === 'record') {
          return this.config.record_command
            ? ['webostv', 'command', {command: this.config.record_command}]
            : ['webostv', 'button', {button: this.config.record_button || 'RECORD'}];
        }
        return ['webostv', 'command', {command: 'media.controls/' + MEDIA[arg]}];
      case 'app':
        return ['media_player', 'select_source', {source: this.favoriteSource(Number(arg))}];
      case 'source':
        return ['media_player', 'select_source', {source: button.dataset.value}];
      case 'sound':
        return ['webostv', 'select_sound_output', {sound_output: button.dataset.value}];
      case 'channels':
        return ['webostv', 'button', {button: this.config.channel_list_button || 'LIST'}];
      default:
        return null;
    }
  }

  updateControlHints() {
    for (const button of this.shadowRoot.querySelectorAll('button[data-action]')) {
      const command = this.actionCommand(button);
      if (!command) continue;
      const reason = button.dataset.action === 'channels' && customElements.get('card-channel-pad')
        ? this.interactionProblem()
        : this.commandProblem(...command);
      const unavailable = String(Boolean(reason));
      if (button.dataset.unavailable !== unavailable) button.dataset.unavailable = unavailable;
      const label = button.getAttribute('aria-label') || button.textContent;
      setAttribute(button, 'title', reason ? label + ' — ' + reason : label);
    }
  }

  rejectCommand(message) {
    if (message !== SOURCE_PENDING_MESSAGE) {
      this.commandSequence++;
      this.feedback(message);
    } else {
      this.sourceFeedback = message;
      this.renderFeedback();
    }
    return false;
  }

  beginWake(target) {
    const wake = {target, owner: this, phase: 'sent', deadline: Date.now() + WAKE_CONFIRM_TIMEOUT_MS, timer: undefined};
    this.wakeRequests.set(target, wake);
    reserveWake(wake);
    this.scheduleWakeTimeout(wake);
    this.feedback('Accensione richiesta. Attendo la conferma del televisore.');
    this.updateControlHints();
    return wake;
  }

  beginStandbyWake(target, script) {
    this.commandSequence++;
    const wake = {
      target, script, owner: this, phase: 'standby', requestedAt: Date.now(), requestedMonotonic: performance.now(), deadline: Date.now() + STANDBY_TIMEOUT_MS,
      sensor: this.config.power_on_sensor,
      threshold: this.config.power_on_standby_watts,
      dwellMs: this.config.power_on_standby_seconds * 1000,
      maxAgeMs: this.config.power_on_sensor_max_age_seconds * 1000,
      lowSince: undefined, invalidSinceStart: false, timer: undefined, standbyTimer: undefined, lockReady: false, readAttempted: false, preflightAttempted: false, preflightApproved: false
    };
    this.wakeRequests.set(target, wake);
    reserveWake(wake);
    this.scheduleWakeTimeout(wake);
    this.feedback(wake.sensor ? 'Accensione richiesta. Attendo lo standby stabile prima di inviare il comando IR.' : 'Accensione richiesta. Attendo la conferma del televisore.');
    this.updateControlHints();
    this.acquireWakeLock(wake);
  }

  // Web Locks adds a best-effort same-origin, cross-tab guard in supported
  // secure contexts. The script must still revalidate/idempotently serialize
  // the actual IR operation across all HA clients and external actuators.
  acquireWakeLock(wake) {
    if (!navigator.locks?.request) {
      wake.lockReady = true;
      this.advanceStandbyWake(wake);
      return;
    }
    const names = wakeKeys(wake.target, wake.script).sort().map(key => 'vz-tv-remote:wake:' + key);
    const acquire = index => navigator.locks.request(names[index], {ifAvailable: true}, lock => {
      if (this.wakeRequests.get(wake.target) !== wake) return;
      if (!lock) {
        this.finishWake(wake, 'Accensione già richiesta in un’altra scheda. Nessun comando IR inviato.');
        return;
      }
      if (index + 1 < names.length) return acquire(index + 1);
      return new Promise(resolve => {
        wake.releaseLock = resolve;
        wake.lockReady = true;
        this.advanceStandbyWake(wake);
      });
    });
    acquire(0).catch(() => this.finishWake(wake, 'Coordinamento accensione non disponibile. Nessun comando IR inviato.'));
  }

  // The compressed frontend state may omit reports of an unchanged value.
  // Read only the configured sensor, at most once to recover a missing report
  // and once just before dispatch. GET does not force polling or state writes.
  async readPowerReport(wake, snapshot, preflight = false) {
    const flag = preflight ? 'preflightAttempted' : 'readAttempted';
    if (wake[flag] || typeof this._hass?.callApi !== 'function' || !lowPower(snapshot, wake.threshold)) return;
    wake[flag] = true;
    if (pendingPowerReads.has(wake.sensor)) {
      this.finishWake(wake, 'Lettura della potenza ancora in corso. Nessun comando IR inviato.');
      return;
    }
    pendingPowerReads.add(wake.sensor);
    let report;
    try {
      report = await this._hass.callApi('GET', 'states/' + wake.sensor);
    } catch {
      // An unavailable or forbidden read cannot authorize a toggle.
    } finally {
      pendingPowerReads.delete(wake.sensor);
    }
    if (this.wakeRequests.get(wake.target) !== wake || wake.phase !== 'standby') return;
    const current = this._hass.states?.[wake.sensor];
    const now = Date.now();
    if (report?.entity_id === wake.sensor && lowPower(current, wake.threshold) && current.state === report.state &&
        timestamp(current.last_changed, now) === timestamp(report.last_changed, now) &&
        freshPowerReading(report, wake.threshold, now, wake.maxAgeMs)) {
      wake.powerReport = report;
      if (preflight) wake.preflightApproved = true;
      this.advanceStandbyWake(wake);
      return;
    }
    if (preflight) this.finishWake(wake, 'Misura di potenza non confermata da Home Assistant. Nessun comando IR inviato.');
  }

  // An IR toggle is safe only while both power and the TV agree that it is off.
  // Read HA's state timestamps and re-check immediately before invoking the script.
  advanceStandbyWake(wake) {
    if (this.wakeRequests.get(wake.target) !== wake || wake.phase !== 'standby' || !wake.lockReady) return;
    clearTimeout(wake.standbyTimer);
    if (document.hidden || wake.deadline <= Date.now() ||
        Math.abs((Date.now() - wake.requestedAt) - (performance.now() - wake.requestedMonotonic)) > CLOCK_SKEW_MS) {
      this.finishWake(wake, 'Standby non confermato. Nessun comando IR inviato.');
      return;
    }
    const data = {entity_id: wake.script};
    const problem = this.commandProblem('script', 'turn_on', data, wake.target, wake);
    if (problem) {
      this.finishWake(wake, problem);
      return;
    }
    const now = Date.now();
    if (wake.sensor) {
      const snapshot = this._hass.states?.[wake.sensor];
      const report = wake.powerReport;
      const matchesReport = report && lowPower(snapshot, wake.threshold) && snapshot.state === report.state &&
        timestamp(snapshot.last_changed, now) === timestamp(report.last_changed, now);
      const reading = freshPowerReading(snapshot, wake.threshold, now, wake.maxAgeMs) ||
        (matchesReport && freshPowerReading(report, wake.threshold, now, wake.maxAgeMs));
      if (!reading) {
        if (wake.preflightApproved) {
          this.finishWake(wake, 'Misura di potenza cambiata. Nessun comando IR inviato.');
          return;
        }
        wake.lowSince = undefined;
        wake.invalidSinceStart = true;
        wake.powerReport = undefined;
        this.feedback('Attendo una misura di potenza valida e recente. Nessun comando IR inviato.');
        this.readPowerReport(wake, snapshot);
        return;
      }
      // Match the server's standby condition: the most recent power change
      // starts a new dwell even when the value remains below the threshold.
      if (wake.lowSince === undefined) wake.lowSince = wake.invalidSinceStart ? now : reading.changed;
      else wake.lowSince = Math.max(wake.lowSince, reading.changed);
      const tvTime = timestamp(this.state?.last_changed, now);
      const offSince = Number.isFinite(tvTime) ? tvTime : wake.requestedAt;
      const remaining = wake.dwellMs - (now - Math.max(offSince, wake.lowSince));
      if (remaining > 0) {
        wake.standbyTimer = setTimeout(() => this.advanceStandbyWake(wake), remaining);
        return;
      }
      if (typeof this._hass?.callApi === 'function' && !wake.preflightApproved) {
        this.readPowerReport(wake, snapshot, true);
        return;
      }
    }

    if (this.pendingCommands.size >= MAX_PENDING_COMMANDS) {
      this.finishWake(wake, 'Comandi in attesa di risposta. Nessun comando IR inviato.');
      return;
    }
    wake.phase = 'sent';
    wake.deadline = now + WAKE_CONFIRM_TIMEOUT_MS;
    this.scheduleWakeTimeout(wake);
    this.call('script', 'turn_on', data, wake.target, wake);
  }

  cancelWaitingWakes(message = null) {
    for (const wake of this.wakeRequests.values()) {
      if (wake.phase === 'standby') this.finishWake(wake, message);
    }
  }

  scheduleWakeTimeout(wake) {
    clearTimeout(wake.timer);
    const remaining = wake.deadline - Date.now();
    const timeout = () => this.finishWake(wake, wake.phase === 'standby'
      ? 'Standby non confermato. Nessun comando IR inviato.'
      : 'Accensione non confermata. Controlla il televisore prima di riprovare.');
    if (remaining <= 0) timeout();
    else wake.timer = setTimeout(timeout, remaining);
  }

  finishWake(wake, message) {
    if (this.wakeRequests.get(wake.target) !== wake) return;
    clearTimeout(wake.timer);
    clearTimeout(wake.standbyTimer);
    this.wakeRequests.delete(wake.target);
    releaseWake(wake);
    if (this.isConnected && this.config?.entity === wake.target && !this.preview) {
      if (message !== null) this.feedback(message);
      this.updateControlHints();
    }
  }

  beginSourceConfirmation(target, source, request) {
    this.cancelSourceConfirmation();
    this.sourceFeedback = '';
    this.feedback('');
    if (this.attrs.source === source) return null;
    const confirmation = {target, source, generation: request.generation};
    this.sourceConfirmation = confirmation;
    confirmation.timer = setTimeout(() => {
      this.finishSourceConfirmation(confirmation, 'Apertura non confermata dal televisore. Verifica eventuali aggiornamenti o richieste sullo schermo.');
    }, SOURCE_CONFIRM_TIMEOUT_MS);
    this.sourceFeedback = SOURCE_WAIT_MESSAGE;
    this.renderFeedback();
    this.updateControlHints();
    return confirmation;
  }

  cancelSourceConfirmation() {
    if (!this.sourceConfirmation) return;
    clearTimeout(this.sourceConfirmation.timer);
    this.sourceConfirmation = null;
  }

  finishSourceConfirmation(confirmation, message) {
    if (this.sourceConfirmation !== confirmation) return;
    this.cancelSourceConfirmation();
    if (this.isConnected && this.config?.entity === confirmation.target &&
        this.generation === confirmation.generation) {
      this.sourceFeedback = message;
      this.renderFeedback();
    }
    this.updateControlHints();
  }

  /** @param {string} domain @param {string} service @param {ActionData} data */
  async call(domain, service, data = {}, target = this.config?.entity, existingWake = null) {
    const problem = this.commandProblem(domain, service, data, target, existingWake);
    if (problem) {
      if (existingWake) this.finishWake(existingWake, problem);
      return this.rejectCommand(problem);
    }
    if (this.pendingCommands.size >= MAX_PENDING_COMMANDS) {
      if (existingWake) this.finishWake(existingWake, 'Comandi in attesa. Nessun comando IR inviato.');
      return this.rejectCommand('Comandi in attesa di risposta. Riprova tra poco.');
    }
    if (domain === 'script' && !existingWake) {
      this.beginStandbyWake(target, data.entity_id);
      return true;
    }

    const request = {sequence: ++this.commandSequence, generation: this.generation, timer: undefined, timedOut: false};
    const current = () => this.isConnected && request.generation === this.generation && request.sequence === this.commandSequence;
    this.pendingCommands.add(request);
    const wake = existingWake || (this.isWakeAction(domain, service) ? this.beginWake(target) : null);
    if (existingWake) {
      this.feedback('Accensione richiesta. Attendo la conferma del televisore.');
      this.updateControlHints();
    }
    const source = domain === 'media_player' && service === 'select_source'
      ? this.beginSourceConfirmation(target, data.source, request) : null;
    if (!wake && !source) this.feedback('');
    request.timer = setTimeout(() => {
      request.timedOut = true;
      // The service promise cannot be cancelled by this card. Keep the
      // reservation until it settles to avoid accumulating timed-out requests.
      if (request.generation === this.generation) this.endHold(true);
      if (current()) this.feedback('Risposta in ritardo. Attendere prima di riprovare.');
    }, COMMAND_TIMEOUT_MS);

    try {
      // Only the configured wake script may replace the validated TV target.
      // Keep service_data entity_id for compatibility with the HA frontend.
      const serviceTarget = domain === 'script' ? data.entity_id : target;
      await this._hass.callService(domain, service, {...data, entity_id: serviceTarget});
      if (!wake && !source && current() && !request.timedOut) this.feedback('');
      return !request.timedOut;
    } catch (error) {
      const message = error instanceof Error && typeof error.message === 'string' && error.message.length <= 160 &&
        !/(?:https?:\/\/|\b(?:token|authorization|password|secret|credential)\b)/i.test(error.message)
        ? error.message : 'Comando non riuscito. Controlla Home Assistant.';
      if (wake) this.finishWake(wake, message);
      else if (source) this.finishSourceConfirmation(source, message);
      else if (current()) this.feedback(message);
      return false;
    } finally {
      clearTimeout(request.timer);
      this.pendingCommands.delete(request);
    }
  }

  feedback(message) {
    this.commandFeedback = message;
    this.renderFeedback();
  }

  renderFeedback() {
    const el = this.shadowRoot.querySelector('.feedback');
    if (!el) return;
    const message = [this.sourceFeedback, this.commandFeedback].filter(Boolean).join(' · ');
    setText(el, message);
    el.hidden = !message;
  }

  openChannels() {
    const target = this.config.entity;
    const command = ['webostv', 'button', {button: this.config.channel_list_button || 'LIST'}];
    const problem = this.interactionProblem(target);
    if (problem) return this.rejectCommand(problem);

    if (customElements.get('card-channel-pad')) {
      const browserMod = window.browser_mod;
      const hasConsumer = typeof browserMod?.service === 'function';
      const detail = {browser_mod: {service: 'browser_mod.popup', data: {
        content: {type: 'custom:card-channel-pad', entity: target, channels: this.config.channels},
        title: 'Canali', size: 'wide'
      }}};
      // A host can also explicitly consume this cancelable browser-local event.
      const event = new CustomEvent('ll-custom', {bubbles: true, composed: true, cancelable: true, detail});
      this.dispatchEvent(event);
      if (hasConsumer || event.defaultPrevented) return;
      // The element by itself does not prove that Browser Mod is running.
      // Offer a local fallback without risking a duplicate appliance action.
      this.page = 'keypad';
      this.renderPage();
      this.feedback('Popup non confermato. Usa il tastierino oppure il telecomando TV.');
      return;
    }
    this.call(...command);
  }

  navigateBack() {
    if (this.page !== 'remote') {
      this.page = 'remote';
      this.renderPage();
      return;
    }
    if (this.preview) return;
    try {
      window.history.pushState(null, '', this.config.back_path || '/home-2-0/home');
      window.dispatchEvent(new Event('location-changed'));
    } catch {
      this.feedback('Pagina di ritorno non disponibile.');
    }
  }

  handleClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const suppressed = this.suppressedPointer;
    if (suppressed && event.detail !== 0 && (event.pointerId === suppressed.pointerId || button === suppressed.button)) {
      this.suppressedPointer = undefined;
      return;
    }
    if (this.hold && event.detail !== 0 && event.pointerId !== this.hold.pointerId) return;

    const [type, arg] = button.dataset.action.split(':');
    if (type === 'tab') {
      this.page = arg;
      this.renderPage();
    } else if (type === 'back') {
      this.navigateBack();
    } else if (type === 'channels') {
      this.openChannels();
    } else {
      const command = this.actionCommand(button);
      if (!command) return;
      const problem = this.commandProblem(...command);
      if (problem) return this.rejectCommand(problem);
      if (type === 'volume') this.showVolumeForMoment();
      this.call(...command);
    }
  }

  canContinueHold(hold) {
    return this.hold === hold && this.active && !this.preview && this.isConnected &&
      hold.target === this.config?.entity && hold.button.isConnected &&
      !document.hidden && (hold.action === 'key:HOME' || this.supports(FEATURES.VOLUME_STEP | FEATURES.VOLUME_SET));
  }

  startHold(event) {
    const button = event.target.closest('button[data-action]');
    if (!button || event.button !== 0 || event.isPrimary === false || this.hold) return;
    this.suppressedPointer = undefined;
    const action = button.dataset.action;
    if (!['key:HOME', 'volume:up', 'volume:down'].includes(action)) return;
    if (this.commandProblem(...this.actionCommand(button))) return;

    const hold = {button, action, pointerId: event.pointerId, target: this.config.entity, triggered: false};
    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      return; // Normal click remains available if pointer capture is unsupported.
    }
    this.hold = hold;
    hold.timer = setTimeout(() => {
      if (!this.canContinueHold(hold)) return this.endHold(true);
      hold.triggered = true;
      if (action === 'key:HOME') {
        this.call('webostv', 'button', {button: 'MENU'}, hold.target);
      } else {
        this.repeatVolume(hold);
        if (this.hold === hold) hold.interval = setInterval(() => this.repeatVolume(hold), HOLD_REPEAT_MS);
      }
    }, action === 'key:HOME' ? 1000 : 500);
  }

  repeatVolume(hold) {
    if (!this.canContinueHold(hold)) return this.endHold(true);
    const service = 'volume_' + hold.action.split(':')[1];
    if (this.commandProblem('media_player', service, {}, hold.target)) return this.endHold(true);
    // Drop repeat ticks while any previous action is in flight. Never queue a
    // volume adjustment that could outlive the gesture or change destination.
    if (this.pendingCommands.size) return;
    this.showVolumeForMoment();
    this.call('media_player', service, {}, hold.target).then(success => {
      if (!success && this.hold === hold) this.endHold(true);
    });
  }

  finishPointer(event, cancelled) {
    if (this.hold?.pointerId === event.pointerId) this.endHold(cancelled);
  }

  endHold(cancelled = false) {
    const hold = this.hold;
    if (!hold) return;
    this.hold = undefined;
    clearTimeout(hold.timer);
    clearInterval(hold.interval);
    if (cancelled || hold.triggered) {
      this.suppressedPointer = {button: hold.button, pointerId: hold.pointerId};
    }
    try {
      if (hold.button.hasPointerCapture(hold.pointerId)) hold.button.releasePointerCapture(hold.pointerId);
    } catch {
      // The browser may already have released capture.
    }
  }

  showVolumeForMoment() {
    this.showVolume = true;
    this.update();
    clearTimeout(this.volumeTimer);
    this.volumeTimer = setTimeout(() => {
      this.clearVolume();
      this.update();
    }, 900);
  }
}

const STYLE = `
:host{display:block;--bg:#11161b;--panel:#1b222a;--control:#232c37;--line:#36434e;--control-border:#475767;--text:#e8edf4;--muted:#a5b2bf;--blue:#8ebdf5;--mint:#9fdbbd;color:var(--text);font:15px/1.25 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;container-type:inline-size}
*{box-sizing:border-box}ha-card{background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:20px;overflow:hidden}main{max-width:440px;margin:auto;padding:10px;display:grid;gap:12px}header{display:flex;align-items:center;gap:9px;min-height:48px}button{font:inherit;color:inherit;cursor:pointer;background:linear-gradient(145deg,#293441,var(--control) 65%);border:1px solid var(--control-border);border-radius:14px;min-width:0;min-height:44px;display:grid;place-items:center;touch-action:manipulation;user-select:none;-webkit-tap-highlight-color:transparent;padding:4px}button[data-unavailable=true]{opacity:.58}button:active{filter:brightness(1.3)}button:focus-visible{outline:2px solid var(--blue);outline-offset:2px}button[aria-pressed=true]{border-color:var(--blue);background:#29435c;color:#d7e8fb}ha-icon{--mdc-icon-size:24px;display:inline-flex}.back{background:none;border:0;width:36px;flex-shrink:0}.tv-icon{color:var(--blue);display:grid;place-items:center}.tv-icon ha-icon{--mdc-icon-size:29px}.identity{flex:1;min-width:0}.identity strong{font-size:17px;font-weight:650}.status{display:flex;align-items:center;gap:5px;color:var(--muted);font-size:12px;margin-top:3px}.status i{width:7px;height:7px;border-radius:50%;background:#687380}.status.online i{background:var(--mint)}.power{width:50px;border-color:var(--blue);background:#20354a;flex-shrink:0}.power ha-icon{--mdc-icon-size:25px}nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;background:var(--panel);border:1px solid var(--line);border-radius:15px;padding:4px}.tab{border:1px solid transparent;background:none;border-radius:11px;gap:3px;font-size:11px;min-height:48px;padding:4px 1px}.tab ha-icon{--mdc-icon-size:20px}.tab[aria-pressed=true]{background:linear-gradient(145deg,#315b83,#263d55);border-color:#8ebdf5;box-shadow:inset 0 0 0 1px #8ebdf533}.panel{background:var(--panel);border:1px solid var(--line);border-radius:17px;padding:10px;display:grid;gap:12px;min-width:0}.row{display:grid;gap:8px}.four{grid-template-columns:repeat(4,minmax(0,1fr))}.five{grid-template-columns:repeat(5,minmax(0,1fr))}.two{grid-template-columns:repeat(2,minmax(0,1fr))}.navigation{display:grid;grid-template-columns:minmax(44px,1fr) minmax(132px,2.85fr) minmax(44px,1fr);align-items:center;gap:8px}.side{display:grid;gap:24px}.side button{padding:0;min-height:48px}.dpad{aspect-ratio:1;max-width:192px;width:100%;margin:auto;position:relative;display:grid;grid-template:repeat(3,1fr)/repeat(3,1fr);background:center/100% 100% no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Cdefs%3E%3ClinearGradient id='g' x2='1' y2='1'%3E%3Cstop stop-color='%232d3946'/%3E%3Cstop offset='1' stop-color='%23232c37'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath fill='url(%23g)' stroke='%2336434e' d='M96 1 C123 1 133 15 137 37 C140 53 145 56 160 60 C183 66 191 80 191 96 C191 115 182 127 160 132 C145 136 140 140 137 155 C132 177 121 191 96 191 C72 191 60 177 55 155 C52 140 47 136 32 132 C10 127 1 115 1 96 C1 77 10 66 32 60 C47 56 52 52 55 37 C60 15 70 1 96 1Z'/%3E%3C/svg%3E")}.dpad button{background:transparent;border:0;border-radius:0;padding:0;min-height:0}.dpad .up{grid-area:1/2}.dpad .left{grid-area:2/1}.dpad .ok{grid-area:2/2;position:relative;border:1px solid #8ebdf5;border-radius:50%;background:#24384a;box-shadow:0 0 8px #8ebdf52a;font-size:17px}.dpad .right{grid-area:2/3}.dpad .down{grid-area:3/2}.app{min-height:47px;font-weight:650}.app-0{color:#e50914}.app-0 ha-icon{--mdc-icon-size:31px}.prime{font-size:12px;line-height:1;text-align:center;letter-spacing:-.3px}.disney{font-size:13px;font-style:italic;letter-spacing:-.5px}.dazn{font-size:10px;line-height:1;letter-spacing:1px;border:1px solid;padding:2px}.rockers{display:grid;grid-template-columns:1fr 1.1fr 1fr;gap:14px;align-items:stretch;padding:0 10px}.rocker{display:grid;grid-template-rows:repeat(3,1fr);background:linear-gradient(145deg,#293441,#232c37);border:1px solid var(--control-border);border-radius:22px;overflow:hidden}.rocker button{background:none;border:0;min-height:44px;border-radius:0}.rocker span{display:grid;place-items:center;font-size:22px;font-weight:650}.middle{display:grid;gap:6px;grid-template-rows:repeat(3,1fr)}.middle button{min-height:44px}.record{color:#ff454d}.five button{min-height:44px}.section-title{display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:650;min-height:32px}.section-title button{width:44px}.options,.keypad{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;font-size:13px}.keypad{grid-template-columns:repeat(3,minmax(0,1fr))}.keypad button{min-height:52px;font-size:20px}.options button{padding:8px;overflow-wrap:anywhere;white-space:normal}.details{display:grid;grid-template-columns:auto 1fr;gap:12px;color:var(--muted);font-size:13px}.details strong{text-align:right;color:var(--text);overflow-wrap:anywhere}.sound-note{color:var(--muted);font-size:12px}.sound-note[hidden]{display:none}.feedback{color:#f6cb75;font-size:12px;overflow-wrap:anywhere}.feedback[hidden]{display:none}
@container(max-width:350px){main{padding:7px;gap:8px}.panel{padding:8px;gap:9px}.row{gap:5px}.navigation{gap:5px;grid-template-columns:minmax(44px,1fr) minmax(132px,2.7fr) minmax(44px,1fr)}.side{gap:15px}.rockers{gap:8px;padding:0 5px}.identity strong{font-size:15px}.tab{font-size:10px}.dpad{max-width:170px}}
@media (max-height:740px){main{gap:8px;padding:7px}.panel{gap:8px;padding:8px}.dpad{max-width:168px}.side{gap:16px}.app{min-height:44px}}
`;
if (!customElements.get(ELEMENT_TYPE)) customElements.define(ELEMENT_TYPE, VzTvRemote);
window.customCards = window.customCards || [];
if (!window.customCards.some(card => card.type === ELEMENT_TYPE)) {
  window.customCards.push({type: ELEMENT_TYPE, name: 'VZ Telecomando TV', description: 'Telecomando LG webOS compatto per Home 2.0'});
}
