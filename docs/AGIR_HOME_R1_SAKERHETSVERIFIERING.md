# Agir Home R1 – kompletterande säkerhets- och releaseverifiering

Datum: 2026-12-08 · Gren: `claude/agir-home-produktanalys` · R1: `907816b` (`907816b682248181f7c515e5d4daffb2241ab970`)

**Status: skrivskyddad verifiering.** Ingen kod, inga migreringar, ingen merge och ingen push har gjorts. Vercel, Supabase och Home Assistant-hubben har inte rörts. Den befintliga R1-planen (`AGIR_HOME_R1_PRODUCTION_PREFLIGHT.md`) är oförändrad; avsnitt 6 här listar bara föreslagna **kompletterande** verifieringssteg.

**Underlag.** Migreringarna `supabase/migrations/20261208100000_r1_security_foundation.sql` (M1) och `…100100_r1_security_enforcement.sql` (M2), klientens säkerhetsgrind (`src/state/store.ts`), Agir (`src/agir/intents.ts`), hubben (`hub/main.ts`), tilläggsfilerna (`agir-hub-addon/agir_hub/*`), testerna (`supabase/tests/security.sql`, `tests/staging/*`) och R1-rapporterna. Hubbpaketet byggdes om från källkod i en tillfällig mapp utanför förrådet för att kontrollera ursprunget (avsnitt 3).

**Verifieringsnivåer som används nedan.**

| Nivå | Betydelse |
|---|---|
| **Kod** | Läst och kontrollerat i källkoden i denna verifiering. |
| **Lokal DB** | `supabase/tests/security.sql` mot en lokal kopia av produktionsschemat: 130/130 (`security-results.txt`). |
| **Staging** | Körd mot staging-projektet `tsamgmiwvdcvwpdetexo` enligt `AGIR_HOME_R1_STAGING_REPORT.md`: DB 130/130, integration 94/94, e2e 15/15, `r1-ui` 5 × 16/16, `r1-lock-ui` 5 × 25/25, rollback 9/9. |
| **Produktion** | **Ingenting i R1 är verifierat i produktion**, eftersom R1 inte är driftsatt. Det enda som är kontrollerat i produktion är läget *före* R1 (15 migreringar, 39 policyer, inga R1-objekt, `agir-hub` v7), läst 2026-12-07 enligt preflight. Det är inte omkontrollerat i denna verifiering. |

---

## 1. R1 och säkerheten

### 1.1 Säkerhetsproblem som R1 åtgärdar

Hålen är de som R1-säkerhetsrapporten (§1) beskriver i produktion 2026-12-07. Kolumnen "Kvar efter R1" bygger på denna verifiering.

| # | Hål i produktion i dag | Åtgärd i R1 | Var kontrollen sker | Verifierat | Kvar efter R1 |
|---|---|---|---|---|---|
| V1 | Alla medlemmar kan skriva i `device_commands`; en gäst utan `las` kan få dörren upplåst | `command_device` med `agir_authorize`; M2 tar bort direkt INSERT/UPDATE | Server (M1 + M2) | Lokal DB, staging (e2e 2.2: gäst nekas) | — |
| V2 | Alla medlemmar kan skriva `alarm` i inställningsklumpen; ägarens telefon speglar till riktigt larm | `set_alarm_mode`; skyddstrigger gör `alarm` oskrivbart för klienter | Server (M1 + M2) | Lokal DB, staging | — |
| V3 | Alla medlemmar kan ändra automationer, scheman och `haMap` (t.ex. "lås upp kl 03", lampa ommappad till låset) | Skyddstrigger: `haMap` endast ägare; automationer, scheman, knappar och egna scener kräver ägare eller vuxen | Server (M2) | Lokal DB (3.2), staging | **Delvis.** Se F1: en vuxen kan fortfarande skapa en automation som hubben utför utan serverbeslut. |
| V4 | Alla medlemmar kan skriva `device_state` och visa falskt "låst" | `report_device_state`; bara hubben sätter `confirmed`; äldre rapporter ignoreras | Server (M1 + M2) | Lokal DB, staging (LK1–LK25) | — |
| V5 | Hubben utförde alla väntande rader utan ny kontroll | `hub_claim_commands` kontrollerar beställaren igen vid hämtning; utgångna kommandon utförs inte | Server (M1, edge function R1) + hubb 1.1.0 | Lokal DB, staging | Kräver att edge function R1 och hubb 1.1.0 driftsätts |
| V6 | En gästs närvaro kunde stänga av larmet via hubben | `hub_presence` ger `kanLarma`; hubben avlarmar bara om någon med `larm` kom hem | Server (edge function) + hubb | Staging | Närvaron är självrapporterad av telefonen |
| V7 | `TRUNCATE` beviljat till `authenticated` | Återkallat | Server (M2) | Lokal DB, staging | — |
| V8 | Obegränsade gissningar på inbjudningskoden | 10 fel per 15 min, loggas | Server (M2) | Lokal DB, staging (I8) | — |
| V9 | Bekräftelse fanns bara i klienten | Serverutfärdad engångsbekräftelse, 60 s, bunden till användare, enhet, operation, kommando och kanal | Server (M1) | Lokal DB, staging (C1–C4) | — |

### 1.2 Kontroller på servern respektive bara i klienten

| Kontroll | Server (Supabase) | Bara klient | Kommentar |
|---|---|---|---|
| Inloggad och medlem i hushållet, ej utgången | ✔ (`agir_member`) | | |
| Enheten tillhör hushållet | ✔ (`devices`-registret) | | |
| Behörighet `ljus`, `varme`, `ladd`, `las` (upplåsning), `larm` | ✔ (`agir_classify`, `agir_authorize`) | | Saknas nyckeln i medlemmens `perms` räknas den som **tillåten** (`coalesce(…, true)`). |
| Lås: `lock.*` och `alarm_control_panel.*` behandlas alltid som lås/larm | ✔ | | Skydd mot ommappning. |
| Upplåsning och avlarmning kräver bekräftelse | ✔ (`confirm` + engångsbekräftelse) | Dialogen (`Bekrafta`, `fraga`) | Servern är den avgörande kontrollen. |
| Vägg, röst och automation får inte låsa upp eller larma av | ✔ (kanalspärr) | | Gäller kommandon som går via `command_device`/`set_alarm_mode`. Se F1 för hubbens egna automationer. |
| Upplåsning när larmet är fullt kräver `larm` | ✔ | | |
| Giltiga kommandon (nycklar, typer, intervall) | ✔ (`agir_valid_patch`) | | |
| Hastighetsgränser (30 kommandon/10 s, 10 bekräftelser/min, 10 fel inbjudningskoder/15 min) | ✔ | | |
| Revisionslogg (`security_events`) | ✔ | | |
| Låset måste vara bekräftat låst innan upplåsning erbjuds | | ✔ (`lastNu` i `store.ts`) | Ärlighetskontroll, ingen behörighetskontroll. |
| Enhetsläget hämtas igen före och efter dialogen | | ✔ | |
| Visa inte optimistiskt läge för riktiga lås | | ✔ (`optimistic`) | |
| Ändringar av inställningsklumpen (roller per nyckel) | ✔ (M2-trigger) | `can()`, `fullBehorighet()` | Klienten döljer, servern spärrar. |
| Vattenventil, fönster, persienner, media, relä, vanligt uttag | **Ingen behörighet** (`perm` = null, inte kritiskt) | | Vattenventilen är struken ur säkerhetsplaneringen (F2, beslut 2026-12-08). |
| Allt i lokalt läge (utan hushåll) | **Ingen** | Endast `can()`, som alltid svarar ja utan hushåll | Se 1.3. |

### 1.3 Blockeras upplåsning utan aktivt hushåll på serversidan?

**Nej, och det kan den inte.** Utan aktivt hushåll går inga kommandon via Supabase. Appen talar då antingen med demoenheter eller **direkt** med Home Assistant via den token som sparats i telefonen (`src/devices/index.ts`). Servern ser inte begäran och kan därför inte stoppa den. Det gäller både med R1 och utan.

| Väg | Utan hushåll | I hushåll med R1 |
|---|---|---|
| Tryck på låset i appen | Upplåsning med ett tryck, ingen dialog (`tryckLas`, `store.ts:339-343`) | Dialog + serverbekräftelse; utförs av hubben eller av telefonen som når låset, först efter serverns OK |
| Larm av i appen | Direkt (`setAlarm`, `store.ts:927-933`) | Dialog + `set_alarm_mode` med bekräftelse |
| Agir Wall, röst | Tillåtet lokalt | Nekas av servern |
| Telefon med Home Assistant-token, modifierad klient eller annat verktyg | Går direkt till Home Assistant | Går också direkt till Home Assistant. Servern kan bara skydda vägar som passerar den. |
| Hubbens egna automationer, scheman och scener | Ingen hubb utan hushåll | **Utförs i hubben utan serverbeslut** (F1) |

Bedömning: lokalt läge kräver att den som använder appen själv har Home Assistant-token, i praktiken ägaren. Risken är därför främst oavsiktliga handlingar (ett tryck, Agir som missförstår), inte obehöriga. Åtgärden är förslag U4 i produktanalysen (Efter R1).

### 1.4 Agir-kommandon för lås, larm och vatten

Agir kör alltid på kanalen `ai` (`intents.ts:31`, `medKanal('ai', …)`).

| Kommando | Klient (Agir) | Server i hushåll (R1) | Verifierat |
|---|---|---|---|
| **Lås upp** | Svarar med en bekräftelseknapp; nekar om låset inte är bekräftat låst (`intents.ts:170-190`) | Kräver `las` + engångsbekräftelse utfärdad för kanalen `ai`. En bekräftelse för `app` gäller inte. | Lokal DB (rad 300–321), staging (C4) |
| **Lås** | Utförs direkt | Tillåtet för alla medlemmar (låsning är alltid säker) | Lokal DB |
| **Larm på** | Utförs direkt | Kräver `larm` | Lokal DB, staging |
| **Larm av** | Bekräftelseknapp (`intents.ts:160-169`) | Kräver `larm` + bekräftelse för `ai` | Lokal DB, staging |
| **"Jag är hemma" / frågor som innehåller "hemma"** | Kör scenen Hemma, som innehåller `alarm: 'off'` (`intents.ts:140`, `scenes.ts:23-25`) | Avlarmningen går via `set_alarm_mode` på kanalen `ai`: klienten visar dialogen "Stänga av larmet?" och servern kräver bekräftelse | Kod. Lokalt läge: avlarmning **utan** bekräftelse. |
| **Vatten på/av** | Utförs direkt, utan bekräftelse, för alla meningar med "vatten" (`intents.ts:154-157`) | **Ingen behörighet och ingen bekräftelse krävs** (`leak` ger `perm` null). Även en gäst kan öppna eller stänga huvudkranen, via alla kanaler. | Kod. Inte täckt av något test. |

**Slutsats:** lås och larm via Agir kräver rätt behörighet och bekräftelse på serversidan när telefonen är i ett hushåll. Vattenventilen gör det inte, varken i klient eller server.

### 1.5 Nya fynd i denna verifiering

Inget av fynden är en regression av R1. R1 förbättrar läget på alla punkter jämfört med produktion i dag. Fynden är restrisker som inte täcks av R1 eller av dess tester.

| # | Fynd | Allvar | Gäller | Underlag |
|---|---|---|---|---|
| **F1** | **Hubbens egna automationer, scheman och scener utförs direkt mot Home Assistant utan serverbeslut.** Hubbens `set()` gör ingen behörighetskontroll och spärrar inte upplåsning (`hub/main.ts:103-110`). `runAction` tar `plug-off:<id>` (`:211`), scener kan innehålla `{ on: false }` för låset och `alarm: 'off'` (`:146-148`), och scheman släcker sina mål med `{ on: false }` (`:425`). Appens gränssnitt erbjuder inte låset i dessa listor, men inställningsklumpen kan skrivas via API:t. Efter M2 kan **ägare och vuxna** skriva automationer, scheman och egna scener. En vuxen kan därmed skapa till exempel en automation "kl 03:00 → `plug-off:k1`" eller "kl 03:00 → `scene:hemma`", som hubben utför utan bekräftelse. Kanalspärren "automation får aldrig låsa upp eller larma av" gäller bara telefonen som kör, inte hubben. | Medel–hög | Hushåll med hubb och fler vuxna än ägaren | Kod. Inget test täcker det. I produktion i dag kör **0 hubbar**. |
| ~~F2~~ | **Struken ur åtgärdsomfattningen (beslut 2026-12-08). Beteendet kvarstår oförändrat i koden och utreds inte vidare.** Ursprunglig iakttagelse: vattenventilen saknar behörighet och bekräftelse. Servern klassar `leak` utan behörighet (M1 `agir_classify`, rad 226), så alla medlemmar, även gäster, kan öppna och stänga huvudkranen via alla kanaler. Agir öppnar utan bekräftelse. Arkitekturdokumentet (`AGIR_HOME_AI_ARCHITECTURE.md` §4) kräver bekräftelse för att öppna. | Medel | Hem med en riktig ventil | Kod. Inget test. |
| **F3** | **Ny medlem blir `vuxen` med alla behörigheter.** `join_household` lägger in rollen `vuxen` utan `perms` (M2 rad 123–124), och saknade behörigheter räknas som tillåtna. Den som har inbjudningskoden får därmed `las` och `larm`, och (efter M2) rätt att skriva automationer, vilket i kombination med F1 ger en väg till upplåsning utan bekräftelse. | Medel | Alla hushåll | Kod. Beteendet är avsiktligt enligt R1, men kombinationen med F1 är inte beskriven. |
| **F4** | Lokalt läge saknar dialog för upplåsning och avlarmning (1.3). | Låg–medel | Telefoner utan hushåll med riktiga lås | Kod. Känt sedan produktanalysen. |
| **F5** | Närvaron som styr hubbens avlarmning rapporteras av telefonen själv. | Låg | Hushåll med hubb och autonärvaro | Känt i R1-rapporten. |

**Åtgärdsförslag.** Den gällande säkerhetsplanen finns i `AGIR_HOME_SAKERHETSPLAN.md`. Förslagen nedan kräver ändringar i hubben, edge function eller databasen, och är därför **Efter R1**:

- F1: hubben utför aldrig upplåsning eller avlarmning från automationer, scheman eller scener; eller hubben låter dem gå via `hub_claim`-vägen med serverbeslut.
- ~~F2~~: struken (beslut 2026-12-08), ingen åtgärd planeras.
- F3: nya medlemmar får en begränsad standardroll eller tomma behörigheter tills ägaren godkänner.

**Beslut som behövs före R1 (inte en ändring i R1):** acceptera F1 och F3 som kända restrisker under R1, med motåtgärden att ingen hubb installeras i hushåll med andra vuxna än ägaren förrän F1 är åtgärdad. I produktion kör i dag 0 hubbar, så risken uppstår först när en hubb installeras.

---

## 2. Säkerhetsverifiering: staging jämfört med produktion

| Område | Lokal DB | Staging | Produktion |
|---|---|---|---|
| Serverbehörighet för enhetskommandon | 130/130 | integration 94/94, e2e 15/15 | **Ej verifierat (ej driftsatt)** |
| Bekräftelser (engångs, bundna, 60 s) | ✔ | C1–C4 | Ej verifierat |
| Kanalspärr vägg/röst/automation | ✔ | D4, D5, D8 | Ej verifierat |
| Skyddstrigger för inställningsklumpen | ✔ | ✔ | Ej verifierat |
| Hubb hämtar och kvitterar med ny kontroll | — | e2e (riktig hubb + mock-HA) | Ej verifierat; 0 hubbar i drift |
| UI: lås, larm, gäst | — | `r1-ui` 5 × 16/16, efter hubbändringen 16/16 | Ej verifierat |
| UI: två telefoner, ett lås, offline, fel | — | `r1-lock-ui` 5 × 25/25, efter hubbändringen 25/25 | Ej verifierat |
| Rollback (M2 ned, M1 ned, edge function v7) | — | 9/9, två gånger | Ej verifierat |
| Byggskydd (förhandsvisningar stoppas) | Byggmatris lokalt | Staging bygger bara staging | Förhandsvisningar av `907816b` misslyckas i alla tre produktionsprojekt (verifierat på Vercel 2026-12-07) |
| Läget före R1 | — | — | 15 migreringar, 39 policyer, inga R1-objekt, `agir-hub` v7 (läst 2026-12-07) |
| F1 | Inte testat | Inte testat | — |

Steg 2–5 och 7 i R1-runbooken innehåller de kontroller som verifierar R1 i produktion efter driftsättning.

---

## 3. Hubbens release

### 3.1 Från vilken commit hubb 1.1.0 byggs och installeras

| Fråga | Svar | Hur det verifierades |
|---|---|---|
| Hur Home Assistant installerar tillägget | Tilläggsbutiken klonar förrådet på den gren som anges efter `#` i förrådsadressen. Den bygger Docker-avbildningen på hemmets egen dator från mappen `agir-hub-addon/agir_hub/`. `Dockerfile` kopierar bara den **incheckade** filen `agir-hub.mjs` och sätter `AGIR_CLOUD` till produktion. Ingen kompilering sker vid installation. | `Dockerfile`, `build.yaml` |
| Vilken gren | `claude/exciting-hamilton-onhtmp` enligt installationstexten i appen (`Konto.tsx:114`) och `config.yaml` (`url`). Varje installation eller ombyggnad tar **grenens senaste commit**. | Kod |
| Vilken commit som senast ändrade hubbfilen | `907816b` ("Fail closed on the Supabase target"). Före det `04ee473`. | `git log -- agir-hub-addon/agir_hub/agir-hub.mjs` |
| Hubbfilen | sha256 `5f68b00aa040dd37…`, identisk i `907816b`, `611045e` (grenens topp) och `c1acc0e` (analysgrenen), och lika med preflightens värde. `config.yaml` och `Dockerfile` är också identiska i alla tre. | `git show <commit>:…` + `sha256sum` |
| Är filen byggd från källkoden i `907816b`? | **Ja, reproducerbart.** En ny build av `hub/main.ts` från `907816b` och från `611045e` ger exakt samma sha256 `5f68b00aa040dd37…`. | esbuild i tillfällig mapp utanför förrådet |
| Hubbens källfiler | `hub/main.ts`, `src/devices/homeAssistantAdapter.ts`, `src/home/model.ts`, `src/home/scenes.ts`, `src/home/tones.ts`, `src/agir/smart.ts` | esbuild metafile |
| Version | Koden säger `1.1.0` (`HUB_VERSION`); `config.yaml` säger fortfarande `1.0.0`. R1-steg 6 höjer `config.yaml`. | Kod |

**Svar:** hubb 1.1.0 är byggd från `907816b`. Den installeras från topp-commiten på `claude/exciting-hamilton-onhtmp` (i dag `611045e`), men innehållet som installeras är bit för bit detsamma som i `907816b`.

### 3.2 Kan installationen få med Atmosfär-commitsen?

**I dag: nej, i praktiken.** Atmosfär-commitsen (`01d0882`–`611045e`) ändrar ingen fil i `agir-hub-addon/`, `repository.yaml` eller hubbens sex källfiler (kontrollerat med `git diff 907816b 611045e`). Docker-bygget använder bara tilläggsmappen. Den installerade hubben är därför identisk med R1.

**Risker framåt:**

1. Grenen är både utvecklingsgren och releasekanal för hubben. En framtida commit på grenen som ändrar `agir-hub-addon/agir_hub/` når **varje ny installation och ombyggnad direkt**, utan versionshöjning. Versionen styr bara erbjudandet om uppdatering till redan installerade hubbar.
2. `npm run build` (som Vercel kör) skriver om både `public/agir-hub.mjs` och tilläggets kopia (`package.json`, skriptet `hub`). På Vercel stannar det i byggmiljön. Men en lokal build följd av en commit kan oavsiktligt ändra tilläggsfilen, och då följer det med till hemmen.
3. R1-steg 6 (versionshöjning) är en push till samma gren. Pushen startar också Vercel-byggen av grenens topp, som innehåller Atmosfär (se 3.4).

### 3.3 Förslag: släpp hubben från en fast version

Inget av detta är gjort. Varje alternativ kräver ditt godkännande.

| Alternativ | Beskrivning | För | Mot |
|---|---|---|---|
| **A. Separat releasegren från `907816b` (rekommenderas)** | Ny gren, t.ex. `agir-hub-release`, skapad från `907816b`, med **en** commit som bara höjer `config.yaml` till `1.1.0` och pekar `url` till releasegrenen. Inga andra commits någonsin, utom nya hubbreleaser. Hemmen lägger till förrådet med `…/fastighet#agir-hub-release`. | Innehåller per konstruktion varken Atmosfär eller annan utveckling. Enkel att granska: diffen mot `907816b` är en rad. Rollback = återställ releasegrenen till föregående release. | Installationstexten i `907816b` (`Konto.tsx:114`) pekar fortfarande på utvecklingsgrenen. Med 0 aktiva hubbar i produktion kan adressen ges till de första hemmen vid installation; texten rättas i appen Efter R1. |
| B. Frys utvecklingsgrenen som releasekanal | Behåll `claude/exciting-hamilton-onhtmp`, gör steg 6 där och pusha sedan aldrig mer till den. All utveckling sker på andra grenar. | Ingen ändring av adresser. | Grenens topp innehåller Atmosfär. Varje push startar Vercel-byggen. Lätt att bryta regeln av misstag. |
| C. Tagg | Släpp från en tagg, t.ex. `agir-hub-v1.1.0`. | Oföränderlig. | Att tilläggsbutiken accepterar en tagg efter `#` är **inte verifierat** här. Rekommenderas inte förrän det är testat. |

**Rekommendation: alternativ A**, med dessa regler:

- Releasegrenens enda skillnad mot `907816b` är `config.yaml` (version och `url`).
- Före push kontrolleras sha256 för `agir-hub.mjs` (`5f68b00a…`) och `Dockerfile` (`5b46f02a…`).
- Ingen kan pusha annat än hubbreleaser till grenen. Grenskydd i GitHub kan läggas till om du vill, men det är en ändring i GitHub-inställningarna som kräver separat godkännande.
- Den nuvarande grenen `claude/exciting-hamilton-onhtmp` slutar användas som releasekanal för hubben, både i dokumentation och, Efter R1, i appens installationstext.

Detta ändrar inte innehållet i R1-steg 6 (hubben blir 1.1.0 från `907816b`), bara varifrån den hämtas. Om du väljer A, räkna det som en komplettering av steg 6, inte en ändring av planen.

### 3.4 Webbappen deployas fortfarande från `907816b`

R1-runbookens steg 4 deployar med `create_deployment`, git-referensen `claude/exciting-hamilton-onhtmp`, sha `907816b` och `target=production`. Det pekar ut rätt commit. Grenens topp (`611045e`, Atmosfär) får inte användas. Föreslagna extra kontroller (avsnitt 6, K4–K6):

1. Efter deploy: deployments metadata ska ha `githubCommitSha` = `907816b682248181f7c515e5d4daffb2241ab970` (fullständigt). Annars avbryt och återgå till `dpl_5xN8…`.
2. Det levande paketet ska innehålla produktionsreferensen `owbfmtzlcbezfhpheyje`, inte stagingreferensen, och **inga** Atmosfär-markörer (t.ex. klassnamnen `at-flik-agir`, `at-sak`, filen `atmos`).
3. Aldrig befordra en förhandsvisning, och aldrig deploya "senaste på grenen".

### 3.5 Risker för Vercel och Supabase

| # | Risk | Utlöses av | Konsekvens | Skydd i dag | Föreslagen kontroll |
|---|---|---|---|---|---|
| R-V1 | Ett Vercel-projekt har `claude/exciting-hamilton-onhtmp` som produktionsgren | Varje push till grenen, t.ex. R1-steg 6 enligt alternativ B | Produktion byggs från grenens topp **med Atmosfär**. Efter V2 lyckas bygget, eftersom produktionsvariablerna finns. | Inget, förrän V5 är bekräftat | V5 före varje push. Med alternativ A pushas inget till den grenen. |
| R-V2 | Förhandsvisningar byggs av varje push | Push till valfri gren som Vercel bevakar | Före V2: bygget avbryts (verifierat). Efter V2: bygget avbryts, eftersom variablerna bara finns i Production. | `cloud-guard.mjs` | Efter V2: en förhandsvisning av en ny push ska fortfarande misslyckas (står redan i 4.3 steg 1). |
| R-V3 | `create_deployment` bygger något annat än `907816b` | Fel referens eller sha | Fel webbapp i produktion | Runbookens kontroll av byggloggen | K4–K6 nedan |
| R-V4 | Stagingprojektet `agir-home-r1-staging` bygger om från grenens topp | Push till grenen, om projektet bevakar den | Staging får Atmosfär, och miljön som verifierade R1 ändras | Okänt vilken gren projektet bevakar | Kontrollera före steg 6, eller välj alternativ A |
| R-S1 | Hubb 1.1.0 installeras före edge function R1 | Installation före steg 3 | Degraderat men säkert enligt preflight 2.3 (ack ger 400, ingen avlarmning vid hemkomst) | Testat på staging | — |
| R-S2 | Webbapp R1 före migrering 1 | Fel ordning | Realtid och kommandon fungerar inte (klienten använder R1-kolumner och R1-RPC:er) | Runbookens ordning | — |
| R-S3 | Migrering 2 medan gamla PWA-klienter skriver direkt | För tidig migrering 2 | Gamla klienter får fel vid skrivning | 24 h-regeln | Komplettera med frågan i 2.5 som räknar direkta skrivningar de senaste 24 h (K9) |
| R-S4 | F1: automation i hubben låser upp eller larmar av | En vuxen skriver en sådan automation och en hubb kör | Upplåsning eller avlarmning utan bekräftelse | Inget | Beslut om restrisk (blockerare B5) |
| R-S5 | Ingen färsk backup | Steg 2 utan backup | Ingen återställning av data vid fel | Migreringarna raderar inga rader | Blockerare B2 |
| R-S6 | `agir-push`/`agir-turn` saknas i förrådet | — | R1 rör dem inte | — | Inget nytt steg. Efter R1: hämta källkoden till förrådet. |

---

## 4. Rekommenderad releaseordning

**Den befintliga R1-ordningen behöver inte ändras.** Ordningen i preflight 4.3 (V1–V5 → M1 → edge function → webbapp `907816b` → röktest → hubb 1.1.0 → M2 efter minst 24 h → övervakning) är fortsatt rätt. Den behöver däremot **kompletteras** med verifieringssteg för de fynd som gjorts här. De föreslås i avsnitt 6 och ändrar varken steg, innehåll eller ordning.

---

## 5. Sammanfattning av svaren

| Fråga | Svar |
|---|---|
| Vilka säkerhetsproblem R1 åtgärdar | V1–V9 (1.1). V3 bara delvis, se F1. |
| Vilka kontroller som sker på servern | Medlemskap, enhet, behörighet, kritiska operationer, bekräftelse, kanal, giltighet, hastighet, revision och skyddstrigger (1.2). |
| Vilka kontroller som bara finns i klienten | Ärlighetskontroller (låst före upplåsning, ny läsning, ingen optimism) och allt i lokalt läge (1.2, 1.3). |
| Blockeras upplåsning utan hushåll på servern? | Nej. Utan hushåll passerar ingen begäran servern (1.3). |
| Kräver Agir rätt behörighet och bekräftelse? | Lås och larm: ja, på servern i hushåll. (Vatten: struket ur planeringen.) |
| Staging jämfört med produktion | Allt R1 är verifierat lokalt och på staging; inget är verifierat i produktion (2). |
| Hubb 1.1.0: commit | Byggd från `907816b`, reproducerbar, sha256 `5f68b00a…`; installeras från topp-commiten på `claude/exciting-hamilton-onhtmp` (3.1). |
| Får installationen med Atmosfär? | Nej i dag, eftersom inga tilläggs- eller hubbfiler ändrats. Risk framåt (3.2). |
| Säker release | Alternativ A: separat releasegren från `907816b` (3.3). |
| Webbappen från `907816b` | Ja enligt runbooken; föreslagna extra kontroller K4–K6 (3.4). |

---

## 6. Föreslagna kompletterande verifieringssteg

Inga av dessa är utförda, och de ändrar inte runbooken. Var och en är skrivskyddad eller en kontroll, utom K3 som är en releaseåtgärd du tar ställning till.

| # | När | Kontroll |
|---|---|---|
| K1 | Före steg 1 | Bekräfta produktionsgren per Vercel-projekt (V5). Ingen får vara `claude/exciting-hamilton-onhtmp` eller `claude/agir-home-produktanalys`. |
| K2 | Före steg 1 | Kontrollera vilken gren stagingprojektet `agir-home-r1-staging` bygger från (R-V4). |
| K3 | Före steg 6 | Beslut om hubbens releasekanal (alternativ A, B eller C i 3.3). |
| K4 | Steg 4 | Deployments `githubCommitSha` = `907816b682248181f7c515e5d4daffb2241ab970`. |
| K5 | Steg 4 | Levande paket: produktionsreferens finns, stagingreferens saknas, Atmosfär-markörer saknas. |
| K6 | Steg 4 | Byggloggen visar "Supabase owbfmtzlcbezfhpheyje (PRODUCTION)" (står redan i runbooken). |
| K7 | Före steg 6 | Releasecommit för hubben: `agir-hub.mjs` sha256 `5f68b00a…`, `Dockerfile` sha256 `5b46f02a…`; diffen mot `907816b` är bara `config.yaml`. |
| K8 | Steg 5 | Röktestet kompletteras med: Agir "lås upp" med bekräftelse, och "Är någon hemma?" när larmet är på (ska visa bekräftelsedialogen, inte stänga av larmet direkt). Bara med ägarkontot. |
| K9 | Före steg 7 | Läsfråga: inga direkta INSERT/UPDATE på `device_commands`/`device_state` från gamla klienter de senaste 24 h. |
| K10 | Före första hubbinstallationen | Bekräfta att hushållet inte har andra vuxna än ägaren, eller att F1 är accepterad som restrisk. |

---

## 7. Kvarvarande blockerare inför R1

> **Uppdaterat 2026-12-08:** B5 ersätts av valet mellan alternativ A och B, och B8 tillkommer. Se `AGIR_HOME_R1_RISKANALYS_ALTERNATIV.md` §10.

| # | Blockerare | Typ | Behövs från dig |
|---|---|---|---|
| **B1** | Produktionsgren för `fastighet-agir-home`, `fastighet-agir-homes` och `fastighet-agir-home-xpm4` (V5, K1) | Verifiering | Grennamn per projekt (Vercel → Settings → Git) |
| **B2** | Färsk backup av `owbfmtzlcbezfhpheyje` eller PITR | Verifiering | Tidpunkt för backupen |
| **B3** | Beslut om Vercel V1–V4 | Beslut | V1 ett produktionsprojekt; V2 tre variabler endast i Production; V3 stoppa byggen i de andra två; V4 radera gamla förhandsvisningar eller regeln "aldrig befordra" |
| **B4** | Hubbens releasekanal (K3) | Beslut | Alternativ A (rekommenderas), B eller C |
| **B5** | Restriskerna F1 och F3 (hubbens automationer, standardroll vid anslutning). F2 är struken. | Beslut | Acceptera dem som kända restrisker under R1 med motåtgärden K10, eller kräv åtgärd före R1. Det senare innebär en ändring av R1 och en ny stagingvalidering. |
| **B6** | Stagingprojektets gren (K2) | Verifiering | Gren för `agir-home-r1-staging` |
| **B7** | Godkännande av körordningen i preflight 4.3 med kompletteringarna K1–K10 | Beslut | Skriftligt godkännande |

Inget annat blockerar. Testerna på staging är gröna, även efter den sista hubbändringen i `907816b`. Hubbpaketet är reproducerbart från `907816b`.
