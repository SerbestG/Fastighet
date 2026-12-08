# Agir Home – produkt- och funktionsanalys

Datum: 2026-12-08 · Gren: `claude/agir-home-produktanalys` · Analyserad kod: `611045e` (R1 `907816b` + designspåret Atmosfär 1–7)

**Status: skrivskyddad analys.** Inget i kod, databas, Vercel, Supabase, edge functions eller Home Assistant-hubben har ändrats. Inga migreringar, byggen till produktion eller driftsättningar har körts. R1 är fryst på `907816b` och dess releaseplan (`AGIR_HOME_R1_PRODUCTION_PREFLIGHT.md`) är oförändrad. Denna gren innehåller bara detta dokument utöver den analyserade koden och slås inte ihop med något.

**Metod.** Genomläsning av `agir-home/` (app, hubb, Supabase-filer, tester), `agir-hub-addon/`, `agir-web/`, `docs/` och git-historiken (84 commits). Påståenden har filhänvisningar; de viktigaste fynden är kontrollerade direkt i koden. Produktionsläget är hämtat från R1-dokumenten, inte från nya anrop mot produktion.

**Statusklasser.**

| Klass | Betydelse |
|---|---|
| **Färdig** | Fungerar hela vägen med riktiga enheter/riktig data. |
| **Delvis** | Vissa vägar fungerar; andra är förenklade, bara lokala, saknar felhantering eller fungerar bara med inloggning. |
| **Endast visuell** | Gränssnittet finns men gör inget riktigt (statiskt, dekorativt eller demodata). |
| **Saknas** | Utlovas i text, länkas eller beskrivs i dokument, men finns inte i koden. |

---

## 1. Sammanfattning

### 1.1 Nuvarande produktstatus

Agir Home är en svensk PWA (React 18 + Vite) för att styra ett hem via Home Assistant, med ett delat hushåll i Supabase och en hubb (Home Assistant-tillägg) som kör automationer dygnet runt. Appen är långt gången som **konsumentupplevelse för ett hem**: ljus, värme, lås, larm, scener, schema, kamera via telefonen, ringklocka, energi efter spotpris och en assistent (Agir). Den är **inte** en färdig produkt för flera kunder:

- Huset är hårdkodat (`Djurhuden 8`, fasta rum och placeringar i `src/home/model.ts`). En ny kund kan inte lägga till egna rum.
- Assistenten är regelbaserad (reguljära uttryck), utan språkmodell.
- Energihistoriken lever i varje telefons `localStorage` och bara medan appen är öppen.
- Det finns ingen betalning, ingen administration av abonnemang och ingen larmcentral, trots att webbplatsen och köpvillkoren beskriver det.
- Serverbaserad behörighet (R1) är färdig och validerad på staging men **inte driftsatt**. Produktionsdatabasen kontrollerar i dag bara medlemskap.
- I produktion kör **ingen hubb** just nu (0 aktiva).
- Agir Home har **ingen CI**; GitHub Actions i förrådet testar bara det andra projektet i samma förråd (Hemvist).

Bedömning: **pilotmogen för ett eller några få hem med teknisk handpåläggning, inte för försäljning i skala.** Vägen dit går via R1, sedan "hemmet som data" (egna rum och enheter), hubb-robusthet och energi i molnet.

### 1.2 Vad som faktiskt fungerar i dag

- Styrning av ljus (på/av, dimmer, färgton), värme, persienner, uttag, laddbox och vattenventil via Home Assistant, med blandat läge (riktiga + demoenheter).
- Ärlig lås- och statusvisning: ett riktigt lås visas aldrig optimistiskt, väntande lägen märks "Väntar på bekräftelse", okänt och offline visas som sådant.
- Konton, hushåll, inbjudningslänk/kod, roller och behörigheter per medlem med tidsgräns, delade inställningar och enhetslägen i realtid.
- Scener (8 inbyggda + egna), schema med mjuk väckning och soluppgång/solnedgång, fysiska knappar, autolåsning, närvarosimulering, hemma/borta.
- Telefonen som kamera (WebRTC), rörelselarm med stillbild, klipp med tid före rörelsen, ytor att ignorera, ringklocka med missade ringningar, Home Assistant-kameror.
- Push till hushållets telefoner, lokala notiser, veckosammanfattning.
- Spotpris (elprisetjustnu.se) och väder (Open-Meteo); smart laddning och Eko-värme efter elpriset; energivy som skiljer uppmätt från uppskattat.
- Agir-assistenten: text och röst (webbläsarens taligenkänning), ett tjugotal kommandotyper, flera kommandon i en mening, upplåsning och avlarmning kräver bekräftelse.
- Agir Wall (väggskärm), Matter-parkoppling via Home Assistant, dörrkoder (Z-Wave) via hubben.
- Ny design (Atmosfär) med ärlig status, delade övergångar och tillgänglighetsstöd, testad med 39 enhetstester och två e2e-sviter.

### 1.3 Största funktionella bristerna

1. **Huset kan inte konfigureras.** Rum och placeringar är hårdkodade; "Lägg till enhet" lägger alltid till en demoenhet; "Lägg till rum" saknas.
2. **Allt som "körs själv" kräver att en telefon har appen öppen eller att en hubb lever.** Ingen hubb kör i produktion i dag.
3. **Energi är per telefon** och saknar elmätare (P1/HAN), nätavgift, moms och solceller.
4. **Affärsflödet saknas:** inga priser i Sortiment ("Pris kommer"), ingen betalning, kameraabonnemanget sätts manuellt i databasen, larmcentral finns inte.
5. **Assistenten förstår nyckelord, inte frågor.** "Är någon hemma?" kör scenen Hemma (som stänger av larmet), "vatten" öppnar huvudkranen utan bekräftelse, "tänd varmt ljus" ändrar värmen.
6. **Lokalt läge saknar skydd.** Utan inloggat hushåll låses dörren upp med ett tryck och larmet stängs av direkt, även mot riktiga enheter via Home Assistant.
7. **Onboarding är ofullständig:** valda roller i "Bor du med någon?" kastas bort, och hubbinstallationen pekar på en utvecklingsgren.

### 1.4 Viktigaste tekniska riskerna

1. Produktionsdatabasen har bara medlemskapskontroll tills R1 driftsätts.
2. Ingen CI och inga tester av assistentens tolkning (`tolka()`) eller hubben (539 rader).
3. Hubbens distributionskanal är en utvecklingsgren (`config.yaml` och `Konto.tsx:114`).
4. Källkoden till `agir-push` och `agir-turn` finns inte i förrådet.
5. Hemligheter i klartext: hubbnyckel (roteras inte), dörrkoder, Home Assistant-token i `localStorage`.
6. Ingen omköning: ett kommando som hubben hämtat (`claimed`) försvinner om hubben kraschar.
7. Hela hushållets inställningar är en JSON-klump där senaste skrivning vinner.
8. Två produkter i samma förråd (Agir Home och Hemvist) med delad CI och delade beroenden.

### 1.5 De 10 högst prioriterade utvecklingsmöjligheterna

Fullständig bedömning i avsnitt 8.

| # | Förslag | Kort motivering | Märkning |
|---|---|---|---|
| 1 | CI för Agir Home + tester av `tolka()` och hubben | Grunden för allt annat; påverkar inte körande kod | Nu |
| 2 | Ärlighetsrättningar i gränssnittet | Tar bort påhittade värden och felaktiga löften | Nu |
| 3 | Säker tolkning i Agir (frågor ≠ kommandon för lås och larm) | Förhindrar oavsiktlig avlarmning | **Efter R1** |
| 4 | Lokalt läge med samma skydd som molnläget | Stänger upplåsning med ett tryck | **Efter R1** |
| 5 | Hubbens releasekanal och tillförlitlighet (egen gren, omköning, version) | Förutsättning för automationer dygnet runt | **Efter R1** |
| 6 | Hemmet som data: egna rum och enheter | Utan detta kan ingen ny kund använda appen | **Efter R1** |
| 7 | Installatörsflöde (elektrikerkod, parkoppling, rumsfoton) | Skalbar leverans via elektriker | **Efter R1** |
| 8 | Energi i molnet med hubbsampling, elområde per hushåll, nätavgift | Pålitliga siffror, säljargument | **Efter R1** |
| 9 | Kommersiellt flöde: priser, abonnemangsadmin, betalning | Intäkter; köpvillkoren lovar redan detta | **Efter R1** |
| 10 | Onboarding och "Lägg till enhet" på riktigt | Första intrycket; kan börja i frontend | Nu (frontend-delen) |

### 1.6 Rekommenderad utvecklingsplan i etapper

| Etapp | Innehåll | Påverkar R1? |
|---|---|---|
| **A – Nu, parallellt med R1** | CI för Agir Home, tester (intents, hubb, insights), ärlighetsrättningar, onboarding/"Lägg till enhet" i frontend, kodsplittring, städning av förrådet (dokumenterat förslag). | Nej. Egen gren, ingen backend, ingen merge före R1. |
| **B – R1 i produktion** | Enligt befintlig runbook. Inget nytt läggs till. | Är R1. |
| **C – Säkerhet och tillförlitlighet (Efter R1)** | Säker tolkning i Agir, skydd i lokalt läge, hubbens releasekanal och omköning (roadmap R2), rotation av hubbnyckel, källkod för `agir-push`/`agir-turn` in i förrådet. | Efter R1 |
| **D – Hemmet som data (Efter R1)** | Rum/enheter i databasen, installatörsroll, flerkundsstöd (roadmap R3). | Efter R1 |
| **E – Automation och energi (Efter R1)** | Händelser och automationsmotor i hubben (R4), energi i molnet med elmätare och tariffer (R5). | Efter R1 |
| **F – Kommersiellt och AI (Efter R1)** | Priser, betalning, abonnemangsadmin, larmcentralpartner; språkmodell med opt-in (R6). | Efter R1 |

---

## 2. Arkitektur i korthet

```
Telefon (PWA, Vercel)                    Supabase (eu-north-1)                      Hemmet
┌──────────────────────┐   PostgREST/RPC  ┌──────────────────────────┐  HTTPS-poll ┌─────────────────────┐
│ React-app            │ ───────────────▶ │ Tabeller + RLS           │ ◀────────── │ Agir Hub (HA-tillägg)│
│ store.ts (1418 rader)│ ◀── Realtime ─── │ RPC (R1: command_device, │   2 s       │ hub/main.ts          │
│ enhetsadapter:       │                  │  request_confirmation …) │ ──────────▶ │   │ REST/WS          │
│  Mock / HA / Hybrid ─┼── direkt HA-token (lokalt läge) ──────────────────────────┼─▶ Home Assistant     │
│ Agir (regler)        │   Edge functions: agir-hub, agir-push, agir-turn          └─────────────────────┘
└──────────────────────┘
Externa källor: elprisetjustnu.se (spotpris), Open-Meteo (väder), Cloudflare TURN/STUN, Web Push.
```

| Del | Var | Kommentar |
|---|---|---|
| Router | `src/router.ts` | Egen router (`go`, `back`, `query`), View Transitions, hash-läge för förhandsvisning. |
| Tillstånd | `src/state/store.ts`, `derived.ts`, `visning.ts` | En stor modul; huvudnyckel `agir.app.v2` i `localStorage`, ett tjugotal andra nycklar. |
| Enheter | `src/devices/*` | `MockAdapter` (demo), `HomeAssistantAdapter` (REST + WebSocket), `HybridAdapter` (blandat). Val sker i `devices/index.ts:24-35`. |
| Moln | `src/cloud/*` | Konto, hushåll, synk av inställningsklumpen (1,2 s debounce), enhetslägen, dörr, kamera, närvaro. |
| Hubb | `hub/main.ts` → `public/agir-hub.mjs` → `agir-hub-addon/agir_hub/` | Samma kod som appens adapter; scheman, automationer, smart laddning, Eko-värme, autolås, larm, dörrkoder. |
| Design | `atmos.css`, `components/atmos/*`, `state/atmosfar.ts` | Atmosfär-systemet (designspåret, ingår inte i R1). |
| Bygge | `cloud-guard.mjs`, `vite.config.ts` | Stoppar bygget om Supabase-mål saknas eller om produktion inte uttryckligen är tillåten (R1). |

### 2.1 Rutter

| Rutt | Skärm | Rutt | Skärm |
|---|---|---|---|
| `/` (även `/kontroller`, `/ljus`) | Hem | `/rum`, `/rummen` | Rum |
| `/huset`, `/klimat`, `/energi`, `/sakerhet` | Planskärmar | `/scener`, `/scen`, `/schema`, `/schema-ny`, `/knappar` | Styrning |
| `/agir` (+ Agir-arket över alla skärmar) | Agir | `/automationer`, `/hushallet`, `/installningar`, `/handelser` | Listor |
| `/meny`, `/automation` | Meny | `/lagg-till`, `/valkommen` | Flöden |
| `/enheter`, `/anslut`, `/sortiment` | Enheter | `/konto`, `/kamera`, `/kamerahandelser`, `/integritet`, `/vagg` | Egna skärmar |

Okända rutter visar Hem. `/kontroller` och `/ljus` nås bara från hubbens push-länkar och visar Hem.

---

## 3. Funktionsinventering

### 3.1 Hem och Rum

| Funktion | Status | Underlag |
|---|---|---|
| Hemskärm: rumsbild, rumsflikar, scenchips, snabbrutor, lägeskapsel | **Färdig** | `screens/Hem.tsx`; scener via `applyScene`. |
| Inomhustemperatur | **Delvis** | Utan sensorvärde visas 21,8° utan märkning (`state/derived.ts:58`). |
| Agir-insikt på Hem | **Färdig** | `agir/insights.ts`, lokala regler. |
| Rumsvy med lampkort, dimmer, färgton, värme, persienner, brytare | **Färdig** | `screens/Rum.tsx`; väntande lägen via `vantarPa`. |
| Enhetsbubblor på rumsfotot | **Färdig** | `components/EnhetsBubblor.tsx`; lås/fönster/värme öppnar bara detaljer. |
| Eget rumsfoto | **Färdig** | Lokalt, synkas till `room_photos` i hushåll. |
| Rumslistan | **Endast visuell / hårdkodad** | `home/model.ts:45,62,80` (`HOME`, `ROOMS`, `PLACEMENTS`). |
| Lägga till rum | **Saknas** | Meny-raden "Lägg till enhet eller rum" leder bara till enhetsflödet. |
| Planritning (`/huset`) | **Färdig** för det fasta huset | `components/FloorPlan.tsx`. |

### 3.2 Säkerhet: lås, larm, kamera

| Funktion | Status | Underlag |
|---|---|---|
| Ärlig låsstatus (`last`, `olast`, `laser`, `laserUpp`, `okant`, `offline`) | **Färdig** | `store.ts:296-337`; inget optimistiskt läge för riktiga lås (`optimistic`, ~`:666`). |
| Bekräftelse vid upplåsning/avlarmning i hushåll | **Färdig i kod, ej i produktion** | `kritiskEnhet` → `Bekrafta` → `request_confirmation` → `command_device` (`store.ts:472-490`, `cloud/enheter.ts:116-149`). Serverdelen är R1. |
| Skydd utan inloggning (lokalt läge) | **Saknas** | `tryckLas` låser upp med ett tryck (`store.ts:339-343`); `setAlarm('off')` körs direkt när `grind` saknas (`store.ts:927-933`). |
| Larm på (helt/skal) | **Färdig** | Via adapter eller server. |
| Autolåsning efter 2 min | **Färdig** | `autoLockAt`; kräver öppen app eller hubb. |
| Närvarosimulering | **Färdig** | Kräver öppen app (eller hubb). |
| Rörelsesensorns batteri | **Delvis** | Visar "batteri 100 %" när värdet är okänt (`components/DeviceSheet.tsx:122`, även `:138`). |
| Telefonen som kamera (WebRTC, mask, rörelse) | **Färdig, bara i hushåll** | `cloud/kamera.ts`, `screens/Kamera.tsx`; TURN via `agir-turn`. |
| Kamerahändelser och klipp | **Färdig, bara i hushåll** | `camera_events`, lagring `kameraklipp`; 30-dagarsrensning sker även i `pg_cron`, klienten rensar när skärmen öppnas. |
| Ringklocka | **Färdig, bara i hushåll** | `components/Ringklocka.tsx`; kanalen `dorr-` kräver bara medlemskap, inte kamerabehörighet. |
| Home Assistant-kameror | **Färdig** | `camera_proxy_stream?token=` (`homeAssistantAdapter.ts:240-241`); token i URL. |
| Kameraabonnemang | **Endast visuell / manuell** | `kamera_aktiv` sätts för hand i Supabase; "Kontakta Agir" saknar kontaktväg. |
| Larmcentral och väktare | **Saknas** | Beskrivs på webbplatsen och i köpvillkoren (349 kr/mån), ingen integration finns. |

### 3.3 Automation, scener, schema

| Funktion | Status | Underlag |
|---|---|---|
| Scener (8 inbyggda + egna, editor) | **Färdig** | `home/scenes.ts`, `screens/Styrning.tsx`; synkas i hushåll. |
| Schema med mjuk väckning, sol upp/ned (NOAA) | **Färdig** | `screens/Styrning.tsx`. |
| Fysiska knappar | **Färdig** | "Testa" simulerar ett tryck. |
| Automationer | **Delvis** | 5 fasta "när" och 5 fasta "gör" (`screens/Lists.tsx:33-35`); körs i `tick()` var 30:e s bara om en telefon har appen öppen eller hubben lever. |
| Vaneförslag | **Färdig** | `agir/smart.ts`; vanor efter minst 4 dagar av 14. |
| Agir Wall (`/vagg`) | **Färdig** | Wake lock, kanal `wall`; priset visas utan "uppskattat"-märkning. |

### 3.4 Agir-assistenten

| Funktion | Status | Underlag |
|---|---|---|
| Regelbaserad tolkning (`tolka()`) | **Färdig** | `agir/intents.ts:67-253`; tolkar och utför i samma steg. |
| Kommandon | **Färdig** | Brytare/uttag med timer, väckning, scener, elpris och billigaste timme, vattenventil, larm, lås, laddbox, persienner, musik/volym, temperatur, ljus/ton, flera kommandon i en mening (`agir/dela.ts`). |
| Bekräftelse för upplåsning/avlarmning | **Färdig** | `intents.ts:163,185`; upplåsning nekas om låset inte bekräftat låst. |
| Frågor tolkas som kommandon | **Fel** | `/jag är hemma\|kommit hem\|hemma/` (`intents.ts:140`) matchar "Är någon hemma?" och kör scenen Hemma, som sätter `alarm: 'off'` (`home/scenes.ts:23-25`). I hushåll fångas avlarmningen av bekräftelsen, i lokalt läge inte. |
| Vattenventil | **Fel** | Alla meningar med "vatten" ändrar ventilen, öppning utan bekräftelse (`intents.ts:154-157`). Struken ur säkerhetsplaneringen 2026-12-08; ingen åtgärd planeras. |
| "Tänd varmt ljus" | **Fel** | Temperaturgrenen (`/varm/`, `intents.ts:213`) kommer före ljusgrenen; tongrenen för "varm" nås inte. |
| Röst | **Delvis** | Webbläsarens taligenkänning (sv-SE) och talsyntes; begränsat i Firefox och iOS-PWA. Kanalen `voice` används aldrig, röst går som `ai`. |
| Integritetslöfte "allt stannar i EU" | **Fel text** | `screens/Agir.tsx:39`; Integritet-sidan säger samtidigt att Chrome skickar tal till Google. |
| Språkmodell, minne, historik, opt-in | **Saknas** | Beskrivs i `AGIR_HOME_AI_ARCHITECTURE.md` (förslag). |
| Agir-arket och orben | **Färdig** (visuellt lager) | `agir/narvaro.ts`, `screens/AgirArk.tsx`; föreslår aldrig upplåsning (test). |

### 3.5 Energi och klimat

| Funktion | Status | Underlag |
|---|---|---|
| Spotpris per elområde | **Färdig** | `live/index.ts:18-30`; 15-minuterspriser medelvärdesbildas per timme; cache per dag utan rensning. |
| Reservpris | **Färdig, märkt** | `PRICE_CURVE` (typisk novemberdag SE3) märkt "Uppskattat"; insikten "snitt" säger ändå "i spotpris" (`energy/engine.ts:153`). |
| Uppmätt vs uppskattat effekt | **Färdig** | `derived.ts:98-111`; i demoläge allt uppskattat. |
| Energihistorik | **Delvis** | Per telefon i `localStorage` (`agir.energi.v1`), sampling en gång per minut bara när appen är öppen. |
| Smart laddning och Eko-värme | **Färdig** | Appen (`tickEnergy`, `store.ts:1105`) och hubben (`hub/main.ts:153-178`). |
| Elområde | **Delvis** | Standard `SE3`, kan väljas av användaren; hubben faller också tillbaka på SE3. Inte kopplat till ort. |
| Elmätare (P1/HAN), sol, batteri, nätavgift, moms, effekttopp | **Saknas** | `EnergiKallaAdapter` är bara ett gränssnitt (`engine.ts:163-171`). |
| Klimat | **Färdig** | Via adaptern; utetemperatur efter vald ort. |
| Raden "Billigast" i Energi | **Endast visuell** | `onOpen` gör inget. |

### 3.6 Konto, hushåll, medlemmar

| Funktion | Status | Underlag |
|---|---|---|
| Logga in, skapa konto, återställ lösenord | **Färdig** | Supabase Auth; SMTP ej konfigurerat enligt README, standardmejl används. |
| Skapa/gå med i hushåll, inbjudningslänk, ny kod, lämna | **Färdig** | `cloud/index.ts`, `screens/Konto.tsx`. |
| Roller, tidsgräns, behörigheter per medlem, dörrkoder, närvarodelning | **Färdig, bara i hushåll** | `/hushallet`. Utan inloggning en hänvisning till Konto. |
| Roll vid anslutning | **Delvis** | Den som går med blir `vuxen` med alla behörigheter tills ägaren ändrar (`join_household`). |
| Lokala `members`/`perms` | **Död kod** | `togglePerm` (`store.ts:1168`) anropas aldrig; Meny visar platshållaren "Du". |
| Hubbinstallation | **Delvis** | Texten pekar på utvecklingsgrenen (`Konto.tsx:114`); den manuella kommandoraden saknar `AGIR_CLOUD`, så hubben startar inte (`hub/main.ts:32-35`). |
| Inställningsraden "Agir Hub" | **Delvis** | Leder till `/enheter`; det finns ingen hubbskärm. |

### 3.7 Enheter, anslutning, sortiment

| Funktion | Status | Underlag |
|---|---|---|
| Anslut Home Assistant (adress, token, mappning) | **Färdig** | `screens/Anslut.tsx`; token sparas i telefonen. |
| Matter-parkoppling | **Delvis** | Via Home Assistants WebSocket (`homeAssistantAdapter.ts:309`). |
| Enhetslista (demo vs riktig, batteri, signal) | **Färdig** | `screens/Enheter.tsx`. |
| "Lägg till enhet" (`/lagg-till`) | **Endast visuell** | Låtsassnurra 700 ms (`Flows.tsx:32`), lägger alltid till en demoenhet (`store.ts:950`); "Visa på ritningen" går till `/` i stället för `/huset`. |
| Sortiment | **Delvis** | Intresseformulär till `leads` fungerar; alla produkter "Pris kommer". |

### 3.8 Onboarding, notiser, händelser, integritet

| Funktion | Status | Underlag |
|---|---|---|
| Välkomstflöde | **Delvis** | Namn, väckningstid, komforttemperatur och vanor sparas; valen i "Bor du med någon?" kastas (`Flows.tsx:156,179`). Omdirigering till onboarding bara från `/`. |
| Genvägar i manifestet (`/?scen=natt\|borta`) | **Färdig** | |
| Lokala notiser per typ | **Färdig** | `notify.ts`; läcka alltid på. |
| Push till hushållet, veckosammanfattning | **Färdig, bara i hushåll** | `agir-push` (källkod saknas i förrådet). |
| Händelser | **Delvis** | Slår ihop lokala händelser och hubbens logg; åtgärdsknappen (`Lists.tsx:445`) är död, inget skapar `HomeEvent.action`. |
| Integritetssida | **Endast visuell** | Statisk text; "mejla oss" saknar adress. |
| "Börja om demot" | **Delvis** | Rensar app och demoenheter men inte Home Assistant-konfiguration eller molnnycklar. |

### 3.9 Webbplatsen (`agir-web/`)

| Funktion | Status | Underlag |
|---|---|---|
| Marknadssida (hero, rum att prova, trygghet, energi, paket, priskalkylator, elektriker, frågor, boka) | **Färdig** | Statisk, eget Vercel-projekt. |
| Bokningsformulär | **Färdig, oskyddat** | Skriver direkt till produktionens `leads` med hårdkodad adress och publik nyckel (`main.js:2-3,245`); ingen captcha eller hastighetsgräns. |
| Integritetspolicy, köpvillkor | **Färdig** som text | Köpvillkoren beskriver faktura och kameraabonnemang. |
| Betalning, avtal, abonnemang | **Saknas** | Ingen betallösning i någon kod. |
| Elområde efter ort, Jämtland | **Saknas** | Öppen uppgift. |

---

## 4. Integrationer

| Integration | Riktning | Status | Underlag |
|---|---|---|---|
| Supabase Auth, PostgREST, Realtime | App ↔ moln | **Färdig** | `cloud/index.ts`; kanaler `hem-`, `enheter-`, `narvaro-`, privata `dorr-`, `kamera-`. |
| R1-RPC:er (`command_device`, `request_confirmation`, `set_alarm_mode`, `report_device_state`, `claim/complete_device_command`, `hub_*`) | App/hubb → moln | **Färdig på staging, ej i produktion** | `supabase/migrations/20261208100000…`. |
| Edge function `agir-hub` | Hubb → moln | **Produktion v7; R1-källan ej driftsatt** | `supabase/functions/agir-hub/index.ts`; CORS `*`. |
| Edge functions `agir-push`, `agir-turn` | App/hubb → moln | **Färdig i produktion, källkod saknas i förrådet** | Preflight 3. |
| Home Assistant REST/WebSocket | App/hubb → hem | **Färdig** | `homeAssistantAdapter.ts`; Supervisor-token i tillägget. |
| Z-Wave-dörrkoder | Hubb → lås | **Delvis** | Bara Z-Wave (`hub/main.ts:489-512`). |
| Matter | App → HA | **Delvis** | Parkoppling via HA. |
| elprisetjustnu.se | App, hubb, edge | **Färdig** | Ingen nyckel, inget avtal; enskild källa. |
| Open-Meteo | App, hubb | **Färdig** | Geokodning + aktuell temperatur. |
| Cloudflare TURN / STUN | App | **Färdig** | Reserv till publika STUN-servrar. |
| Web Push (VAPID) | Moln → telefon | **Färdig** | Service worker `public/sw.js:61-80`. |
| `pg_cron` | Moln | **Färdig** | Rensar kamera, logg, historik och koder (30/7 dagar), kommandon efter 1 dag. |
| Betalning, larmcentral, elnätsbolag, elmätare | — | **Saknas** | |

**Beskrivet i arkitekturdokumenten men inte byggt:** `get_home_snapshot`, `command_many`, `activate_scene`, automationstabeller och `run_automation`, energitabeller och RPC:er, `agir-ai`, `agir-api`, tabellen `integrations` (hashad hubbnyckel, rotation, versionshuvud), `events`/`events_since`, lease och sekvensnummer för kommandon, installatörsroll, `notification_prefs`, kapabilitetsmodellen. `command_device` har en annan signatur än i `AGIR_HOME_API_CONTRACTS.md` (`p_patch` i stället för `p_command`, ingen `correlation_id`).

**Tabeller utan klientanvändning:** `alerts` (bara `agir-push`), och R1:s `devices`, `command_confirmations`, `security_events`, `join_attempts` (avsiktligt serverinterna).

---

## 5. Säkerhetsbild (som den är, R1 oförändrat)

| Område | I produktion i dag | Med R1 (fryst, väntar) | Kvar efter R1 |
|---|---|---|---|
| Kommandon till enheter | Medlem kan skriva direkt i `device_commands` | Serverbehörighet, engångsbekräftelse 60 s, kanalspärr för vägg/röst/automation | Lokalt läge och direkt Home Assistant-token går förbi servern |
| Larm | Klumpen `household_state` skrivbar | `set_alarm_mode`, skyddstrigger | Hubbens egna hemma/borta-scener anropar `ha.setAlarm` direkt (`hub/main.ts:148,371-389`) |
| Enhetsläge | Skrivbart av klienten | Bara hubben sätter `confirmed`; äldre rapporter ignoreras | — |
| Gå med i hushåll | Utan begränsning | 10 misslyckanden per 15 min, revision | Ny medlem får full behörighet som standard |
| Avlarmning vid närvaro | Självrapporterad närvaro | Kräver `larm`-behörighet och närvaro senaste 15 min | Närvaron är fortfarande självrapporterad |
| Hemligheter | Hubbnyckel och dörrkoder i klartext | Oförändrat | Rotation, hashning |

---

## 6. Kvalitet, tester och förråd

| Område | Läge |
|---|---|
| Enhetstester | 39 (`node:test`): smart/dela 11, molnmål 9, energi 6, atmosfär 4, hotspots 4, närvaro 3, register 2. |
| E2E | `tests/e2e/smoke.cjs`, `agir-2.0.cjs`, `webbplats.cjs` mot lokal förhandsvisning; Playwright kommer från rotprojektets beroenden. |
| Staging | `tests/staging/*` (integration 94, e2e 15, `r1-ui` 16, `r1-lock-ui` 25, DB 130) kräver staging-Supabase och mock-HA. |
| Testluckor | Ingen test av `tolka()`, `hub/main.ts`, `useSamtal`, `insights.ts`, `live/index.ts`. |
| CI | `.github/workflows/ci.yml` testar bara Hemvist; `agir-home` är inte en workspace i roten. **Agir Home har ingen CI.** |
| Förrådet | Två produkter (Hemvist i `packages/`, `e2e/`, `leverans/`, `tools/`; Agir Home i `agir-home/`, `agir-hub-addon/`, `agir-web/`). `repository.yaml` gör förrådet till ett HA-tilläggsförråd. Två lockfiler. |
| Genererat i git | `public/agir-hub.mjs` och kopian i tillägget (kan glida isär); ca 5,7 MB skärmbilder i `tests/e2e/`; en `.pyc`-fil. `dist/` ignoreras. |
| Paket | Ett JS-paket över 500 kB utan kodsplittring; esbuild 0.21 (känd sårbarhet i utvecklingsservern, påverkar inte produktionsbygget). |
| Byggskydd | `cloud-guard.mjs` stoppar bygget utan uttryckligt mål och tillåter produktion bara i Vercel-produktion med flagga (R1). |

---

## 7. Tekniska risker

| # | Risk | Sannolikhet | Konsekvens | Åtgärd (se avsnitt 8) |
|---|---|---|---|---|
| T1 | Produktionsdatabasen saknar serverbehörighet tills R1 | Hög (nuläge) | Hög | R1 enligt plan |
| T2 | Ingen CI, otestad tolkning och hubb | Hög | Hög | U1 |
| T3 | Assistenten utför åtgärder på frågor (avlarmning) | Medel | Hög | U3 |
| T4 | Lokalt läge utan bekräftelse mot riktiga lås och larm | Medel | Hög | U4 |
| T5 | Hubbens releasekanal är en utvecklingsgren; tilläggsversionen 1.0.0 matchar inte koden 1.1.0 | Hög | Medel | U5 (R1:s steg 6 hanterar versionen) |
| T6 | `claimed`-kommandon tappas vid hubbkrasch; push/logg/ack utan omförsök | Medel | Medel | U5 |
| T7 | Källkod för `agir-push` och `agir-turn` finns bara i produktion | Medel | Medel | U5 |
| T8 | Hubbnyckel och dörrkoder i klartext, ingen rotation; HA-token i `localStorage` och URL | Medel | Hög | U11 |
| T9 | Inställningsklumpen: senaste skrivning vinner | Medel | Låg–medel | U6 |
| T10 | Energidata per telefon ger olika siffror | Hög | Låg–medel | U8 |
| T11 | `leads` utan spamskydd | Medel | Låg | U12 |
| T12 | Gamla PWA-klienter lever kvar i cache efter skärpta regler | Medel | Medel | Hanteras i R1 (24 h före migrering 2); senare uppdateringsprompt |
| T13 | Två produkter i ett förråd, delad CI och beroenden | Hög | Låg–medel | U13 |
| T14 | Löften i marknadsföring utan leverans (larmcentral, priser) | Hög | Medel (förtroende, avtal) | U9, U2 |

---

## 8. Utvecklingsmöjligheter

Skalor: **Nytta** låg/medel/hög. **Komplexitet** S (dagar), M (1–2 veckor), L (3+ veckor). **Risk** = risk att införandet orsakar fel eller regression.
**Märkning:** *Nu* = kan göras på en separat gren utan att röra R1:s säkerhets- eller backendytor. **Efter R1** = påverkar säkerhetslogik, databas, edge functions, hubben eller behörigheter.

| # | Förslag | Affärsnytta | Användarnytta | Komplexitet | Risk | Beroenden | Märkning |
|---|---|---|---|---|---|---|---|
| U1 | **CI och tester för Agir Home**: GitHub Actions med typkontroll, enhetstester, bygge mot staging och e2e mot förhandsvisning; tester av `tolka()`, `insights`, `live` och hubbens logik med mockad HA | Hög (snabbare, säkrare leveranser) | Indirekt hög | M | Låg (rör ingen körande kod) | Beslut om arbetsflöde; inga hemligheter för produktion | **Nu** |
| U2 | **Ärlighetsrättningar**: 21,8° och "batteri 100 %" → "okänt"; texten "allt stannar i EU"; stale texter (kamerans plats, "Visa på ritningen"); "Billigast"-raden; e-postadress på Integritet; "uppskattat" på Wall-priset; insikten "i spotpris" | Medel (förtroende, varumärke) | Hög | S | Låg | Ingen | **Nu** |
| U3 | **Säker tolkning i Agir**: frågor besvaras i stället för att utföras; tolkning ger en plan som körs separat (ActionPlan); ordning ljus/värme. (Vattenventilen struken ur planeringen 2026-12-08.) | Medel | Hög | M | Medel (säkerhetsyta) | U1 (tester först) | **Efter R1** |
| U4 | **Skydd i lokalt läge**: samma bekräftelse för upplåsning och avlarmning även utan hushåll; spärr för vägg/röst lokalt | Medel | Hög | S–M | Medel (säkerhetsyta) | R1 i produktion | **Efter R1** |
| U5 | **Hubbens release och tillförlitlighet**: egen releasegren/taggar för tillägget, versionskontroll, lease och omköning av `claimed`, omförsök för push/logg/ack, hubbskärm i appen, rättad installationstext; källkod för `agir-push`/`agir-turn` in i förrådet | Hög | Hög | M–L | Medel | R1 steg 6 klart; roadmap R2 | **Efter R1** |
| U6 | **Hemmet som data**: rum, enheter och kapabiliteter i databasen; ägaren lägger till rum och enheter; ersätter hårdkodade `model.ts` (behålls som demo) | Hög (krav för fler kunder) | Hög | L | Medel–hög (migreringar, backfill) | R1; roadmap R3 | **Efter R1** |
| U7 | **Installatörsflöde**: elektrikerroll, parkoppling, rumsfoton och mappning på plats, överlämning till kund | Hög (skalbar leverans) | Medel | M–L | Medel | U6 | **Efter R1** |
| U8 | **Energi i molnet**: hubbsampling dygnet runt, timserier per hushåll, elområde per hushåll/ort, nätavgift och moms, elmätare (P1/HAN) | Hög (säljargument, besparing) | Hög | L | Medel | U5, U6; roadmap R5 | **Efter R1** |
| U9 | **Kommersiellt flöde**: priser i Sortiment, abonnemangsadmin för kamera, betalning/fakturaunderlag, avtal; partner för larmcentral eller justerade löften | Hög (intäkter) | Medel | L | Medel (betalning, juridik) | Beslut om betalpartner och larmcentral; R1 | **Efter R1** |
| U10 | **Onboarding och "Lägg till enhet" på riktigt**: spara rollval eller skicka inbjudan, guidad anslutning av Home Assistant, riktig enhetsupptäckt i stället för demoenhet | Hög (aktivering) | Hög | M | Låg (frontend-del) | Frontend-delen ingen; enhetsregistrering i moln kräver U6 | **Nu** (frontend), **Efter R1** (molndel) |
| U11 | **Hemlighetshantering**: hashad och roterbar hubbnyckel, dörrkoder genererade och lagrade säkert, HA-token aldrig i paket eller URL | Medel | Medel | M | Medel | R1; tabellen `integrations` | **Efter R1** |
| U12 | **Webbplatsens formulär via edge function** med hastighetsgräns och spamskydd; elområde efter ort; Jämtland | Låg–medel | Låg | S | Låg–medel (backend) | — | **Efter R1** (backenddelen) |
| U13 | **Förrådsstruktur**: flytta Agir Home till eget förråd eller tydlig monorepo-struktur, egen lockfil, ta bort genererade filer och stora bilder ur git | Medel | — | M | Medel (byggen, tilläggsförrådets URL) | R1 helt driftsatt (tilläggsförrådet pekar på nuvarande förråd) | **Efter R1** |
| U14 | **Kodsplittring och prestanda**: dela upp paketet (>500 kB), lat laddning av kamera, Agir, Styrning | Medel | Medel (snabbare start) | S–M | Låg | U1 | **Nu** |
| U15 | **Automationsmotor i hubben**: fler villkor/åtgärder än 5+5, körs dygnet runt oberoende av telefoner, historik | Hög | Hög | L | Medel–hög | U5, U6; roadmap R4 | **Efter R1** |
| U16 | **Språkmodell för Agir** med opt-in, serverbekräftelse, ingen kritisk åtgärd utan bekräftelse, EU-behandling | Medel–hög (differentiering) | Hög | L | Hög (säkerhet, integritet, kostnad) | U3, U1; beslut om leverantör och integritetstext; roadmap R6 | **Efter R1** |
| U17 | **Händelser med åtgärder**: åtgärdsknapp i Händelser, filtrering, länk till rätt skärm | Låg | Medel | S | Låg | — | **Nu** |
| U18 | **Tillgänglighet och språk**: genomgång enligt WCAG 2.2 AA för alla skärmar, engelska som andra språk | Medel | Medel | M | Låg | — | **Nu** |

### 8.1 Prioritering

Prioriteringen väger affärsnytta och användarnytta mot risk, och sätter först det som gör allt senare arbete säkrare.

1. **U1** CI och tester – *Nu*
2. **U2** Ärlighetsrättningar – *Nu*
3. **U3** Säker tolkning i Agir – *Efter R1* (första punkt efter R1)
4. **U4** Skydd i lokalt läge – *Efter R1*
5. **U5** Hubbens release och tillförlitlighet – *Efter R1*
6. **U6** Hemmet som data – *Efter R1*
7. **U7** Installatörsflöde – *Efter R1*
8. **U8** Energi i molnet – *Efter R1*
9. **U9** Kommersiellt flöde – *Efter R1*
10. **U10** Onboarding och "Lägg till enhet" – *Nu* (frontend), *Efter R1* (molndel)

U3 och U4 rör säkerhetslogik och väntar därför till efter R1, men de bör vara det första som görs då. Fram till dess skyddar R1:s serverbekräftelse alla hem som är inloggade i ett hushåll; riskerna gäller lokalt läge och demoläge.

---

## 9. Utvecklingsplan i etapper

| Etapp | När | Innehåll | Klart när | R1-påverkan |
|---|---|---|---|---|
| **A** | Nu, parallellt med R1 | U1, U2, U14, U17, frontend-delen av U10; dokumenterat förslag till U13 | CI grön; ärlighetsfynden stängda; inga ändringar i backend | Ingen. Separat gren, ingen merge före R1. |
| **B** | Efter ditt godkännande | R1 enligt runbook (avsnitt 10) | Migrering 2 applicerad, 48 h övervakning utan regression | Är R1 |
| **C** | Efter R1 | U3, U4, U5, U11 | Säkerhetstester för tolkning och lokalt läge; hubb med lease och omköning; hubbnyckel roterbar | Efter R1 |
| **D** | Efter C | U6, U7, molndelen av U10, U13 | En ny kund kan installeras utan kodändring | Efter R1 |
| **E** | Efter D | U8, U15, U12 | Energi och automationer körs i hubben dygnet runt | Efter R1 |
| **F** | Efter E | U9, U16, U18 | Betalande kunder; AI med opt-in | Efter R1 |

Grov tidsåtgång (en utvecklare): A 1–2 veckor, C 2–3 veckor, D 3–4 veckor, E 4–6 veckor, F 4–6 veckor. Siffrorna stämmer med uppskattningen i `AGIR_HOME_IMPLEMENTATION_ROADMAP.md` (R2–R6).

---

## 10. R1: kvar att verifiera före godkännande

Från `AGIR_HOME_R1_PRODUCTION_PREFLIGHT.md`, oförändrat. Inget av detta har utförts.

| # | Punkt | Kan verifieras här? | Behövs från dig |
|---|---|---|---|
| 1 | Produktionsgren för `fastighet-agir-home`, `fastighet-agir-homes`, `fastighet-agir-home-xpm4` | Nej (inte i API:t) | Grennamn per projekt (Settings → Git) |
| 2 | Färsk backup av `owbfmtzlcbezfhpheyje` eller PITR | Nej (inget backup-API) | Tidpunkt för backupen |
| 3 | V1 ett produktionsprojekt | — | Beslut |
| 4 | V2 tre variabler, endast Production | — | Godkännande |
| 5 | V3 stoppa byggen i de två andra projekten | — | Beslut (ev. radering separat) |
| 6 | V4 radera ~108 gamla förhandsvisningar eller regeln "aldrig befordra" | — | Beslut (radering går inte att ångra) |
| 7 | V5 produktionsgrenen får inte vara R1-grenen | Följer av punkt 1 | — |
| 8 | Körordningen i preflight 4.3 | — | Godkännande som helhet |

**Redan verifierat (läst i R1-dokumenten under denna analys):** UI-sviterna kördes om på staging efter hubbändringen i `907816b`: `r1-ui` 16/16, `r1-lock-ui` 25/25, e2e 15/15.

**Iakttagelser från analysen som rör R1:s genomförande (inga ändringar gjorda):**

- Home Assistant-tilläggets förråd pekar på grenen `claude/exciting-hamilton-onhtmp` (`agir-hub-addon/agir_hub/config.yaml`, `Konto.tsx:114`). R1:s steg 6 (versionen till 1.1.0) innebär en push till den grenen, som också bär designspåret Atmosfär. Designcommitsen rör inte `agir-hub-addon/`, `hub/`, `public/agir-hub.mjs` eller `supabase/` (kontrollerat med `git diff 907816b..611045e`), så hubben påverkas inte, men webbappens produktionsdeploy måste fortsatt ske från commit `907816b` och inte från grenens topp.
- Tilläggets hubbfil på grenen är redan R1-hubben (1.1.0) medan `config.yaml` säger 1.0.0. En nyinstallation före R1 får alltså R1-hubben mot edge function v7. Enligt preflight 2.3 är den kombinationen testad och säker (ack ger 400, ingen avlarmning vid hemkomst).
- Den manuella hubbinstruktionen i `Konto.tsx:119-124` saknar `AGIR_CLOUD`, så en manuellt startad R1-hubb avslutas direkt. Tillägget påverkas inte (adressen sätts i `Dockerfile`).

---

## 11. Källor

- Kod: `agir-home/src/**`, `agir-home/hub/main.ts`, `agir-home/supabase/**`, `agir-home/tests/**`, `agir-hub-addon/**`, `agir-web/**`, `.github/workflows/ci.yml`.
- Dokument: `AGIR-2.0-AUDIT.md`, `AGIR_HOME_IMPLEMENTATION_ROADMAP.md`, `AGIR_HOME_*_ARCHITECTURE.md`, `AGIR_HOME_API_CONTRACTS.md`, `AGIR_HOME_R1_*`, `AGIR_HOME_REDESIGN.md`, `AGIR_HOME_ATMOSFAR.md`.
- Git-historik 2026-08-31 till 2026-12-07.
