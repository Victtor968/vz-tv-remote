# VZ TV Remote

Telecomando personalizzato per TV LG webOS in Home Assistant, progettato per un utilizzo quotidiano su iPhone 16. L'interfaccia compatta riunisce i comandi su una superficie tattile, mantenendo le funzioni del telecomando webOS e le viste dedicate ad app, sorgenti e informazioni. La card si adatta anche a larghezze diverse.

<p align="center">
  <img src="iphone-16-home-assistant.jpg" width="360" alt="Schermata reale di VZ TV Remote su iPhone 16, nella dashboard Home Assistant del progetto, con LG QNED80T6A online e tutti i principali comandi del telecomando">
</p>

*Screenshot reale acquisito direttamente da iPhone 16 nell'installazione Home Assistant di Vittorio, con il televisore LG QNED80T6A collegato in Wi-Fi.*

Il progetto nasce dall'esigenza di ridisegnare il telecomando per lo schermo dello smartphone e conservare la praticità di un telecomando completo. Durante lo sviluppo sono stati aggiunti controlli di affidabilità dei comandi, conferma delle sorgenti, gestione della pressione prolungata, riduzione degli aggiornamenti DOM e protezioni contro invii duplicati durante l'accensione.

## Funzionalità

- Accensione e spegnimento, navigazione direzionale, OK, Home, Indietro, Exit, menu e impostazioni.
- Tastierino numerico, comandi per canali, volume, mute e selezione delle uscite audio disponibili.
- Accesso rapido a Netflix, Prime Video, Disney+ e DAZN, elenco app e sorgenti HDMI tramite webOS.
- Controlli multimediali, registrazione quando supportata dal modello e informazioni sul televisore.
- Accensione standard tramite Home Assistant, oppure accensione alternativa mediante script e Broadlink IR per televisori che perdono la connessione di rete in standby.
- Opzione per verificare la potenza della TV prima dell'invio IR, con conferma dello stato e protezione dai duplicati.

## Schermate su iPhone 16

Tutte e cinque le immagini del README sono screenshot reali acquisiti direttamente da iPhone 16 nell'app Home Assistant. Le quattro immagini seguenti mostrano le app disponibili, le sorgenti TV e HDMI, le informazioni del televisore e la tastiera numerica del telecomando.

| App | Sorgente |
| :---: | :---: |
| <img src="iphone-16-app.jpg" width="300" alt="Scheda App con preferiti e applicazioni disponibili"> | <img src="iphone-16-sorgente.jpg" width="300" alt="Scheda Sorgente con Canali TV e ingressi HDMI 1, 2 e 3"> |

| Info | Tastiera numerica |
| :---: | :---: |
| <img src="iphone-16-info.jpg" width="300" alt="Scheda Info con stato, sorgente, uscita audio e controlli multimediali"> | <img src="iphone-16-tastiera-numerica.jpg" width="300" alt="Tastiera numerica da 0 a 9 con Indietro e OK"> |

## Installazione manuale

1. In Home Assistant apri **Impostazioni → Dispositivi e servizi**, aggiungi l'integrazione [LG webOS TV](https://www.home-assistant.io/integrations/webostv/), associa il televisore quando è acceso e conferma l'abbinamento sullo schermo.
2. In **Strumenti per sviluppatori → Stati**, individua l'entità `media_player` del televisore. Negli esempi useremo `media_player.webos_tv`, da sostituire con quella reale.
3. Scarica [vz-tv-remote.js](vz-tv-remote.js) usando il pulsante di download del file GitHub. Copialo in `/config/www/vz-tv-remote/vz-tv-remote.js`. Se hai appena creato la cartella `www`, riavvia Home Assistant.
4. Abilita la modalità avanzata del tuo profilo se necessaria, vai in **Impostazioni → Dashboard → Risorse**, aggiungi l'URL `/local/vz-tv-remote/vz-tv-remote.js?v=2.0.0` con tipo **Modulo JavaScript**. Vedi la [guida alle risorse frontend](https://contributors.home-assistant.io/frontend/custom-ui/resources/).
5. Modifica la dashboard, aggiungi una card **Manuale** e incolla uno dei due esempi qui sotto. Verifica e salva. Per riprodurre la disposizione della foto, usa una vista a pannello con una singola card oppure una sezione a larghezza piena sul telefono.

Il modulo è autonomo e funziona senza compilazione JavaScript. Le dipendenze npm sono necessarie soltanto per i test di sviluppo.

## Esempio 1 — TV LG con Wake-on-LAN

Configura l'integrazione [Wake-on-LAN](https://www.home-assistant.io/integrations/wake_on_lan/) e abilita sul televisore la funzione di accensione da rete (il nome varia a seconda della versione webOS). Ethernet è generalmente più affidabile di Wi-Fi per il risveglio. In Home Assistant crea un'automazione con il seguente YAML, sostituendo l'entità e l'indirizzo MAC dimostrativo con quelli del tuo televisore.

```yaml
alias: Accendi LG TV con Wake-on-LAN
triggers:
  - trigger: webostv.turn_on
    entity_id: media_player.webos_tv
actions:
  - action: wake_on_lan.send_magic_packet
    data:
      mac: "02:11:22:33:44:55"
mode: single
```

Il trigger ufficiale webOS reagisce a `media_player.turn_on`. [Documentazione del trigger e requisiti](https://www.home-assistant.io/triggers/webostv.turn_on/).

Configurazione della card:

```yaml
type: custom:vz-tv-remote-v2
entity: media_player.webos_tv
name: LG TV Salotto
back_path: /lovelace/home
```

Sostituisci `back_path` con l'indirizzo della tua vista di ritorno. Prova prima l'azione `media_player.turn_on` a televisore spento, poi il pulsante di accensione della card. Se il televisore non è raggiungibile in standby, valuta l'esempio Broadlink. La card richiede uno stato HA `off` o `standby` per avviare l'accensione.

## Esempio 2 — TV LG Wi-Fi con accensione Broadlink IR

Nell'installazione reale del progetto, la TV LG collegata via Wi-Fi perde la raggiungibilità dopo lo spegnimento e il risveglio di rete risulta inaffidabile. Broadlink permette di inviare l'impulso infrarosso come un telecomando fisico, mentre webOS gestisce le altre funzioni quando la TV torna online.

### 1. Configura Broadlink e apprendi il comando

Associa il tuo dispositivo RM tramite l'integrazione [Broadlink](https://www.home-assistant.io/integrations/broadlink/). Collocalo dove possa raggiungere il ricevitore IR del televisore. In **Strumenti per sviluppatori → Azioni**, esegui il seguente YAML e premi il tasto di accensione del telecomando originale quando Broadlink entra in apprendimento.

```yaml
action: remote.learn_command
target:
  entity_id: remote.broadlink_salotto
data:
  device: lg_tv
  command: power
  command_type: ir
```

Usa un codice `Power On` dedicato se disponibile sul modello. Il tasto Power convenzionale può alternare accensione e spegnimento, perciò l'esempio successivo usa lo stato webOS e un sensore di potenza in W per ridurre il rischio di un impulso quando il TV è già acceso. Il sensore è opzionale nella card, raccomandato quando il comando IR è un toggle.

### 2. Crea uno script di sola accensione

Aggiungi una presa o un misuratore di potenza al televisore e individua l'entità con unità `W` (qui `sensor.tv_power`). Misura il valore reale di standby e quello a TV accesa, quindi scegli una soglia che li separi. I valori 15 W, 15 s e 120 s illustrano la configurazione collaudata nel progetto. Devono essere compatibili con il comportamento del tuo TV e la frequenza dei report del sensore.

In **Impostazioni → Automazioni e scene → Script**, crea uno script, passa all'editor YAML e incolla:

```yaml
alias: VZ TV Accensione Broadlink
mode: single
max_exceeded: silent
sequence:
  - condition: template
    value_template: >-
      {% set p = states.sensor.tv_power %}
      {% set tv = states.media_player.webos_tv %}
      {% set ts = as_timestamp(now()) %}
      {{ p is defined and p is not none and tv is defined and tv is not none
         and tv.state in ['off', 'standby']
         and p.attributes.unit_of_measurement == 'W'
         and p.attributes.get('restored', false) != true
         and is_number(p.state) and 0 <= p.state | float < 15
         and 0 <= ts - as_timestamp(p.last_reported, 0) <= 120
         and ts - as_timestamp(p.last_changed, ts) >= 15
         and ts - as_timestamp(tv.last_changed, ts) >= 15 }}
  - action: remote.send_command
    target:
      entity_id: remote.broadlink_salotto
    data:
      device: lg_tv
      command: power
      num_repeats: 1
  - wait_template: >-
      {{ states('media_player.webos_tv') in ['on','idle','playing','paused','buffering']
         and is_number(states('sensor.tv_power'))
         and states('sensor.tv_power') | float >= 15 }}
    timeout: '00:01:30'
    continue_on_timeout: true
```

Verifica in HA l'ID assegnato allo script, per esempio `script.vz_tv_accensione_broadlink`. La modalità `single` serializza gli avvii di questo script. Il controllo si ripete lato server immediatamente prima del comando, con un solo invio IR e un'attesa di conferma. Se la TV è già accesa, il sensore è scaduto o indisponibile, oppure non è ancora stabilmente in standby, l'invio viene bloccato. Dopo un timeout, controlla il TV prima di riprovare. Attenzione ai telecomandi fisici e alle automazioni che possono agire contemporaneamente fuori dallo script. Se hai già un controller che gestisce priorità manuale e accensione idempotente, usa un wrapper `single` con precondizioni equivalenti che delega direttamente al controller esistente, conservandone la logica. [Documentazione degli script](https://www.home-assistant.io/docs/script/).

### 3. Configura la card

```yaml
type: custom:vz-tv-remote-v2
entity: media_player.webos_tv
name: LG TV Salotto
power_on_script: script.vz_tv_accensione_broadlink
power_on_sensor: sensor.tv_power
power_on_standby_watts: 15
power_on_standby_seconds: 15
power_on_sensor_max_age_seconds: 120
back_path: /lovelace/home
```

Sostituisci tutte le entità e il percorso di ritorno. Le soglie nella card e nello script devono essere coerenti. La card usa il tuo script per accendere e l'integrazione webOS per spegnere. Non interrompe l'alimentazione della presa. Prova con la TV accesa, spenta da poco e spenta da tempo. Verifica che pressioni ripetute non causino più di un impulso e che lo stato finale sia confermato.

## App, canali e opzioni

## Configurazione

| Opzione | Uso |
|---|---|
| `entity` | Obbligatoria. Una sola entità `media_player`. |
| `name` | Titolo opzionale. In assenza si usa il nome dell'entità. |
| `power_on_script` | Entità script opzionale per accensione alternativa, ad esempio un comando IR tramite Broadlink. |
| `power_on_sensor` | Sensore di potenza opzionale in W per confermare lo standby prima di inviare lo script IR. |
| `power_on_standby_watts` | Soglia esclusiva dello standby, default 15 W. |
| `power_on_standby_seconds` | Tempo continuo di standby prima dell’invio IR, default 15 secondi. |
| `power_on_sensor_max_age_seconds` | Età massima del report di potenza HA, default 120 secondi, massimo 600 e almeno pari al tempo di standby. |
| `back_path` | Percorso locale del dashboard per il pulsante Indietro. Default `/home-2-0/home`, per le installazioni esistenti. |
| `channels` | Configurazione opzionale trasmessa alla card dei canali, se presente. |
| `app_sources` | Mappa dei preferiti ai nomi esatti delle sorgenti installate. |
| `input_sources` | Lista facoltativa dei nomi esatti di ingressi personalizzati o rinominati, da aggiungere a quelli riconosciuti automaticamente. |
| `sound_outputs` | Lista facoltativa degli identificatori audio effettivamente supportati dal modello. |
| `channel_list_button` | Tasto remoto per l'elenco canali, default `LIST`. |
| `record_button` | Tasto remoto di registrazione, default `RECORD`. |
| `record_command` | Endpoint specifico del modello, da usare in alternativa a `record_button`. |

Home Assistant espone gli ingressi e le applicazioni LG webOS in un unico attributo `source_list`. La scheda **Sorgente** riconosce le porte HDMI, AV, USB e analoghe e le denominazioni comuni del sintonizzatore (ad esempio `Canali TV` e `Live TV`). La scheda **App** mostra le altre voci effettivamente offerte dal televisore, oltre ai quattro preferiti. Gli ingressi rinominati dal televisore, come `PlayStation` o `Decoder`, possono essere identificati esplicitamente:

```yaml
input_sources:
  - PlayStation
  - Decoder
```

Aggiungi questa opzione alla configurazione della card, utilizzando i nomi esatti presenti in `source_list`. Il controllo delle sorgenti continua a utilizzare l'elenco completo di Home Assistant, senza creare voci inesistenti. La classificazione automatica si basa sui nomi, poiché l'integrazione non espone una categoria distinta per ogni elemento. [Riferimento ufficiale LG webOS TV](https://www.home-assistant.io/integrations/webostv/#finding-the-available-sources).

Il nome delle sorgenti viene confrontato con `source_list`. Il componente attende che HA riporti la sorgente selezionata per un massimo di 45 secondi, blocca una richiesta duplicata verso la stessa sorgente e segnala l’eventuale mancata conferma senza riavviare automaticamente l’app. Lo stato di conferma resta visibile anche durante altre azioni come la regolazione del volume. Se la TV mostra un aggiornamento dell’app, completarlo dal televisore prima di riprovare. Le uscite audio possono variare con il televisore e l'impianto collegato. Se il TV non espone un elenco degli output, le opzioni configurate sono preferibili ai preset comuni. Senza uno script alternativo, l’accensione da spento richiede il supporto di wake-on-LAN o del trigger webOS configurato in HA. Per un TV wireless che non risponde da spento, puoi impostare un singolo script HA che realizzi l’intento di accensione senza un toggle indiscriminato. Ad esempio:

```yaml
power_on_script: script.tv_accendi
```

La card attende la conferma dello stato per un massimo di 90 secondi, senza ritentare automaticamente. Se è impostato il sensore di potenza, attende al massimo 60 secondi che la TV sia spenta e la potenza rimanga sotto la soglia per il tempo richiesto. Un cambio di configurazione, `pagehide`, la perdita di visibilità o lo scollegamento annullano l’eventuale invio IR ancora in attesa.

Il sensore deve esporre una misura valida in W, con timestamp HA recente. La card preferisce `last_reported` e usa `last_updated` oppure `last_changed` se il frontend omette il timestamp del report. Se necessario, legge lo stato del solo sensore attraverso la REST API HA; effettua al massimo una lettura di recupero e una di conferma appena prima dell’invio, quando `hass.callApi` è disponibile. La lettura non forza un aggiornamento del dispositivo e non scrive stati nel Recorder. Un valore scaduto, incompleto, ripristinato, contraddittorio o una lettura di conferma non riuscita blocca il comando. Adeguare il limite di età alla cadenza reale del sensore. Se lo script è assente, non disponibile o già in esecuzione, non viene inviato un altro comando.

Le prenotazioni sono condivise tra tutte le istanze della card nella stessa pagina, per target e script. Se il browser supporta Web Locks in un contesto sicuro, sono coordinate anche le schede della stessa origine. Nelle altre condizioni resta attivo il coordinamento all'interno della pagina. Il backend deve comunque garantire un intento di sola accensione idempotente: serializzare il controllo immediatamente prima del comando IR e ricontrollare lo stato/potenza adeguati, anche per comandi provenienti da altri dispositivi, automazioni o utenti. Se uno script esistente implementa un toggle manuale o opera in modalità `parallel`, verificare l'interazione e preferire un wrapper di sola accensione con modalità `single` quando è possibile preservare la priorità dei comandi prevista dall'installazione. La card non modifica gli script.

L'integrazione [Browser Mod](https://github.com/thomasloven/hass-browser_mod) e il componente personalizzato `card-channel-pad` sono opzionali per il popup dei canali. Senza una disponibilità rilevabile del popup è previsto un tastierino locale. In assenza del componente popup il tasto canali usa il comando TV.

## Comportamento e limiti

- Le azioni per il televisore sono controllate rispetto all'entità, alla connessione, allo stato, alle capacità, a un elenco di azioni consentite e ai servizi esposti da HA. I payload vengono validati prima della richiesta. Il controllo nativo HA è reso inattivo quando il televisore è spento e si usa uno script di accensione alternativo. Un pulsante attenuato può essere premuto per mostrare la ragione dell'indisponibilità.
- Il volume in ripetizione ha una sola richiesta in volo per card. Le altre pressioni non possono generare più di due richieste pendenti. Se una risposta è in ritardo, il posto resta occupato finché la promessa HA termina, evitando l'accumulo di richieste.
- La pressione prolungata si interrompe su cancellazione, cambio target, indisponibilità, perdita di connessione, perdita di visibilità o rimozione della card.
- Il test browser usa dati sintetici. La revisione corrente è stata collaudata su Home Assistant Core 2026.12.3, frontend 20261125.7 e LG webOS QNED80T6A via Wi-Fi, con lo script dedicato di protezione lato server. Le suite sintetiche sono state eseguite su Chromium 145, WebKit 26.0 e Firefox 146.0.1. Sei profili mobile emulati hanno superato la verifica di layout e comandi touch. La versione minima supportata, gli altri modelli/client fisici, la configurazione dei permessi reali e i conteggi dettagliati di I/O del Recorder richiedono ulteriori prove.
- Nel laboratorio Core 2026.12.3, una chiamata a uno script può avviare la sequenza anche se l’utente non ha permessi di controllo sulla relativa entità. Il diniego sul dispositivo finale ha impedito l’effetto IR simulato, ma gli script intermedi sono stati avviati. Un ruolo con controllo specifico del dispositivo IR ha potuto raggiungerlo attraverso il wrapper pur senza controllo dell’entità script. Verificare separatamente diritti di invocazione, effetti intermedi ed effetti finali prima di adottare criteri di accesso più restrittivi. Il wrapper YAML documentato protegge l’idempotenza operativa.
- I tasti `RECORD` e `LIST` sono elencati nel [riferimento aiowebostv](https://github.com/home-assistant-libs/aiowebostv/blob/main/aiowebostv/buttons.py). Il supporto effettivo è dipendente dal modello.

## Aggiornamento e ripristino

Conservare il file JS attualmente installato e la configurazione della card, sostituire la risorsa con la revisione valutata, aggiornare il parametro di versione URL e ricaricare il dashboard. Per il ripristino, rimettere il file precedente con il relativo URL e ricaricare; verificare che la card sia caricata correttamente e che la configurazione punti alle entità previste. Le opzioni aggiunte hanno default compatibili con le configurazioni esistenti; il sensore deve essere in grado di fornire report con frequenza adeguata.

## Test di regressione isolati

Le due suite impiegano 80 scenari funzionali e di regressione e 50 verifiche mirate di affidabilità, sicurezza e prestazioni. Usano Chromium sandboxato, WebKit oppure Firefox headless, contesti isolati, senza autenticazione o chiamate reali ai dispositivi. Le origini utilizzate per verificare Web Locks sono sintetiche e le risposte HTTP sono generate in memoria dal fixture. In WebKit e Firefox la sola prova HTTPS intercettata richiede di disattivare la modalità offline del browser; il blocco generale delle richieste rimane attivo e sono autorizzate esclusivamente le due risposte sintetiche.

Eseguire in una copia locale della cartella della card, con Node.js 25.5.0 (versione utilizzata nell'audit) e npm. Il lockfile include ESLint 10.17.0, Playwright 1.58.2, Istanbul Lib Instrument 6.0.3 e Istanbul Lib Coverage 3.2.2. Le dipendenze servono esclusivamente all'ambiente di sviluppo.

```sh
npm ci --ignore-scripts
npx playwright install chromium webkit firefox
npm run audit
AUDIT_BROWSER=webkit npm run audit
AUDIT_BROWSER=firefox npm run audit
npm run coverage
AUDIT_BROWSER=chromium npm run mobile
AUDIT_BROWSER=webkit npm run mobile
```

Il comando `npm run audit` esegue sintassi, lint ed entrambe le suite sul motore selezionato, con codice di uscita diverso da zero se almeno uno scenario fallisce o è bloccato. Il runner avvia WebKit e Firefox in gruppi di massimo 12 scenari per limitare il consumo di risorse e impone un timeout per gruppo. Il workflow `.github/workflows/audit.yml` usa GitHub Actions con runner macOS, azioni fissate a commit, permessi di sola lettura e matrice Chromium/WebKit/Firefox, copertura su Chromium e verifica mobile su Chromium e WebKit. Si attiva se questa cartella diventa la radice di un repository GitHub. Le dipendenze e il runtime Node non sono necessari in Home Assistant. Il workflow esegue nuovamente le prove in GitHub Actions. I risultati storici documentati qui provengono dal collaudo locale del 30 dicembre 2026.

Il comando `npm run coverage` strumenta una copia temporanea del JS con Istanbul e somma la copertura di tutte le pagine di prova. Il risultato dell'audit precedente alla separazione delle schede è 591/591 righe, 107/107 funzioni, 723/723 istruzioni e 682/682 rami. Alcuni rami difensivi sono attivati con fault injection esplicita; i risultati riguardano il sorgente strumentato. `npm run mobile` esegue verifiche touch e di geometria su profili emulati da Playwright.

### Changelog della revisione di audit

- Freschezza del sensore, preflight di sola lettura, coordinamento della richiesta di accensione tra istanze e schede compatibili, annullamento su pagehide e discontinuità dell'orologio.
- Feedback di sorgente indipendente, validazione di azione e payload, gestione prudente degli errori, protezione del controllo nativo.
- Ottimizzazione degli aggiornamenti HA basata sulle entità rilevanti e ampliamento dei test con lint e comandi di audit riproducibili.
- Collaudo reale del 30 dicembre 2026: tre cicli di accensione riusciti, tre impulsi IR complessivi, richieste concorrenti respinte dal backend e ripristino dello stato iniziale. Audit integrativo: 127 scenari sintetici su ciascuno dei tre motori, copertura Istanbul completa e sei profili mobile emulati. La matrice dei permessi nel Core della stessa versione ha rilevato il comportamento degli script descritto nei limiti.


## Risultati del collaudo e limiti

Audit HA Code Auditor del 30 dicembre 2026, sulla revisione precedente alla separazione delle schede App e Sorgente (SHA-256 `75d683f75a15ecbeaa4ca313f7b075e48b0c7d354e58fdb5eb74113a1689599c`). Punteggio ponderato **94,25/100**. Production Ready nell'ambito locale collaudato con account autorizzato; Release Candidate per installazioni che richiedono separazione rigorosa delle autorizzazioni tra script e dispositivi. I risultati storici riguardano quella revisione. La correzione delle schede è sottoposta a regressione separata.

| Verifica | Risultato |
|---|---|
| Regressione Chromium, WebKit e Firefox | 127 scenari ciascuno, 381/381 complessivi |
| Copertura Istanbul | 591/591 righe, 107/107 funzioni, 723/723 istruzioni, 682/682 rami |
| Layout e touch su mobile emulato | 6/6 profili (iPhone SE, 13, 15, iPad Mini, Pixel 7, Galaxy S9+) |
| Sintassi e lint | Superati |
| Accensione Broadlink su TV reale | 3/3 cicli e 3 impulsi IR complessivi; doppia pressione e richieste concorrenti verificate |
| Netflix e Prime Video, volume, mute, canali | Verificati su LG QNED80T6A con HA Core 2026.12.3 |
| Test permessi HA in laboratorio | 62/66 criteri; 4 scostamenti nell'invocazione degli script |
| Effetti finali catena IR simulata | 6/6 rispetto al permesso sul dispositivo IR; effetti intermedi da verificare |

Il collaudo a tre cicli dimostra il funzionamento nell'installazione provata. Gli screenshot reali documentano il layout su iPhone 16; la matrice automatizzata usa i sei profili indicati. La compatibilità completa con altre versioni HA, firmware, app Companion, modelli e configurazioni di sicurezza richiede ulteriori prove. Registrazione, riproduzione di contenuti specifici, uscite audio alternative, popup Browser Mod e funzionamento a lungo termine restano da verificare sul campo. Non sono state rilevate scritture dirette della card nel Recorder; il volume effettivo delle transazioni e degli eventi HA non è stato misurato. Il typecheck JS strict presenta ancora diagnostiche da risolvere. La versione minima di HA non è stabilita.

### Correzione App e Sorgente

La revisione `d4ce84c77e6e00085962d9edd05f85dda2208a161c2f056db61fd2b11e078a9d` separa gli ingressi dalle app e aggiunge `input_sources`. Verifiche del 30 dicembre 2026:

- Sintassi e lint superati. Chromium 145: 130/130 scenari, inclusi tre nuovi test di classificazione, configurazione e transizioni della lista.
- WebKit 26.0 e Firefox 146.0.1: 7/7 verifiche mirate ciascuno, incluse navigazione, sicurezza del rendering e conservazione del focus.
- Dashboard reale: la scheda Sorgente ha mostrato soltanto Canali TV, HDMI 1, HDMI 2 e HDMI 3; la scheda App ha mostrato le 27 voci rimanenti e i preferiti. Comandi fisici non inviati durante questa verifica.

La regressione completa multi-browser, la copertura strumentata e il nuovo punteggio complessivo per questa revisione rimangono da eseguire.

## Crediti e licenza

- Progetto di riferimento [LG-WebOS-Remote-Control](https://github.com/madmicio/LG-WebOS-Remote-Control) di **Maurizio (madmicio)** e contributori, con sviluppo in collaborazione con **Piotr Machowski**. Il riferimento GitHub è presente anche nel modulo originale installato. Il progetto originale è distribuito con [licenza MIT](https://github.com/madmicio/LG-WebOS-Remote-Control/blob/master/LICENSE).
- Adattamento grafico per iPhone 16, sviluppo e collaudo sul campo: **Vittorio ([Victtor968](https://github.com/Victtor968))**, con assistenza di Codex e metodologia HA Code Auditor. Gli screenshot reali acquisiti da iPhone 16 mostrano la sua installazione e sono pubblicati con il suo consenso.
- Ringraziamenti agli autori di [Browser Mod](https://github.com/thomasloven/hass-browser_mod) e [channel-pad](https://github.com/madmicio/channel-pad), componenti opzionali distribuibili separatamente secondo le rispettive condizioni.

Il progetto è pubblicato con licenza [MIT](LICENSE), conservando l'attribuzione originale. I marchi dei prodotti e dei servizi appartengono ai rispettivi titolari.
