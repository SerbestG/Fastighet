# Agir Home · S3.1 Statisk säkerhetsgranskning av skrivvägar och behörighetskontroller

**Status:** Enbart statisk analys av koden i förrådet. Ingen kod ändrad, ingen SQL körd, ingen kontakt med staging eller produktion.
**Datum:** 2026-12-08
**Underlag:** gren `claude/agir-home-produktanalys`, HEAD `5c36d8c`. Alla sökvägar nedan är relativa till förrådets rot.

| Kortnamn | Fil |
|---|---|
| BASE | `agir-home/supabase/baseline/01_production_2026-12-07.sql` (produktionsschemat före R1) |
| M1 | `agir-home/supabase/migrations/20261208100000_r1_security_foundation.sql` |
| M2 | `agir-home/supabase/migrations/20261208100100_r1_security_enforcement.sql` |
| HUBFN | `agir-home/supabase/functions/agir-hub/index.ts` (byte-identisk med det som är driftsatt på staging, v12, enligt S2-verifieringen) |
| HUB | `agir-home/hub/main.ts` (den fysiska hubben, v1.1.0; de byggda kopiorna `agir-hub-addon/agir_hub/agir-hub.mjs` och `public/agir-hub.mjs` innehåller samma logik) |
| HA | `agir-home/src/devices/homeAssistantAdapter.ts` |
| STORE | `agir-home/src/state/store.ts` |
| ENH | `agir-home/src/cloud/enheter.ts` |
| CLOUD | `agir-home/src/cloud/index.ts` |
| TEST | `agir-home/supabase/tests/security.sql` |
| `dorr.ts`, `kamera.ts`, `narvaro.ts` | `agir-home/src/cloud/` (filnamnet används direkt) |
| ALTB | `docs/AGIR_HOME_R1_ALTB_SAKER_SPARR.md` (spärrtriggern `agir_r1_block_join`; finns bara i dokumentet, inte som migreringsfil) |

Med radnummer avses rader i filen, till exempel `M1:251–289`. **EJ VERIFIERAT** betyder att det inte finns kod i förrådet som visar hur det fungerar.

---

## 1. Sammanfattning

R1:s serverkontroller fungerar för de vägar de omfattar, alltså de anrop som går via `command_device`, `request_confirmation`, `set_alarm_mode` och `report_device_state`:
- medlemskap kontrolleras med utgångstid;
- roll och behörighet kontrolleras;
- enheten måste finnas i registret;
- vissa kanaler (vägg, röst, automation) nekas helt för upplåsning och avlarmning;
- bekräftelsen gäller en gång, i 60 sekunder, och är bunden till hash;
- dubbla kommandon fångas med idempotensnyckel;
- antalet anrop begränsas per användare;
- händelserna loggas i `security_events`.

Klienten kan inte skriva i `device_commands` eller `device_state` direkt (`M2:23–37`). Telefonen som kör hushållet skickar upplåsning och avlarmning till servern med kanalen `automation`, och servern nekar dem (`STORE:841–845`, `STORE:927–930`, `M1:283–287`, `M1:317–318`).

**Den fysiska Agir Hub går däremot förbi alla dessa kontroller.** Hubben läser automationer, scheman, scener och knappar ur `household_state` och utför dem direkt i Home Assistant. Det sker utan serverbehörighet, utan bekräftelse och utan `security_events`. Exempel:
- `plug-off:<lås>` låser upp dörren;
- en egen scen med `alarm:'off'` larmar av;
- ett schema som stängs av låser upp låset.

Alla med rollen `vuxen` får skriva dessa nycklar (`M2:47–48`), också en vuxen som saknar behörigheten `las` eller `larm`. Serverns spärr ”automationer får aldrig låsa upp eller larma av” gäller alltså bara automationer som körs i en telefon, inte i hubben. Detta är **CRITICAL** (C1).

Tre **HIGH**-fynd förstärker C1:
- `join_household` ger rollen `vuxen` till alla som har inbjudningskoden. Koden har sex hexadecimala tecken, går aldrig ut och kan läsas av alla medlemmar, gäster inräknade. Det är i dag stängt bara av spärrtriggern i ALTB.
- Behörigheter som inte anges blir `true`, så en gäst får `las` och `larm` om ägaren inte uttryckligen tar bort dem.
- Garage- och grindportar (cover/switch), vattenventilen och reläer kräver ingen behörighet alls.

**Rekommendation:** S3 bör inte gå vidare till kontrollerade skrivtester av lås och larm förrän C1 och H1–H2 är åtgärdade eller uttryckligen riskaccepterade. Läsande och nekande tester som inte påverkar fysiska enheter kan genomföras redan nu (avsnitt 9).

---

## 2. Arkitektur och var kontrollen sker

```
 Telefon (app, Agir-AI, vägg, röst)
   │  supabase-js med användarens JWT (authenticated)
   ▼
 PostgREST ──► SECURITY DEFINER-RPC:er (M1, M2) ──► agir_authorize / agir_authorize_alarm  ◄── FLÖDE A: servern avgör
   │               │
   │               └─► device_commands (status queued) ──► realtid ──► den som kör hushållet
   │
   └─► RLS-tabeller (household_state, member_presence, door_codes, device_history …)
            │
            ▼  (hubben läser hushållets inställningar via agir-hub GET med x-agir-hub-token)
 Agir Hub (HUB) ──► Home Assistant REST ──► lås, larm, relä, ventil, port                    ◄── FLÖDE B: ingen serverkontroll
 Telefon med HA-token (adaptern HA) ──► Home Assistant REST                                   ◄── FLÖDE B
```

### 2.1 Flöde A: kommandon som går via serverns behörighetskontroll

| Steg | Kod | Kontroll |
|---|---|---|
| 1 | `ENH:100–113` (`kommando`) och `ENH:116–135` (`grind.kritiskt`) | Klienten anropar `request_confirmation` och `command_device` |
| 2 | `M1:399–460` `command_device` | Idempotens (407–415), takt 30 per 10 sekunder (416–417), `agir_authorize` (`M1:251–289`) och bekräftelse via `agir_consume_confirmation` (`M1:335–345`) |
| 3 | `M1:611–632` `hub_claim_commands` | **Ny serverkontroll vid utförandet:** för gamla kommandon får utgå, skaparen kontrolleras på nytt (medlemskap och behörighet) och status sätts till `claimed`, så att kommandot inte kan köras två gånger |
| 4 | `HUB:131–142` `kommandon()` | Hubben kontrollerar `expires_at` lokalt (138) och anropar `set()` |
| 4b | `ENH:168–175` `utfor` och `M1:569–591` `claim_device_command` | En telefon med Home Assistant tar kommandot. Servern kontrollerar skaparen på nytt och att rollen är `agare` eller `vuxen` |
| 5 | `M1:634–651` `hub_ack_commands` och `M1:593–604` `complete_device_command` | Resultatet rapporteras och loggas |

**Kontrollen sker** i `agir_authorize` och `agir_authorize_alarm` vid beställningen, och på nytt vid uttaget (`hub_claim_commands`, `claim_device_command`). Ett kommando som redan är uttaget kan inte köras igen från databasen. Hubben själv kontrollerar bara utgångstiden.

### 2.2 Flöde B: kommandon som går direkt från hubben eller en HA-telefon till enheten

| Källa | Kod | Vad som utförs | Serverkontroll |
|---|---|---|---|
| Hubbens automationer | `HUB:228–238` `trigger` och `HUB:207–226` `runAction` | `plug-off:<id>` blir `set(id,{on:false})` för **valfritt id** (211); `on:<id>`; `scene:<id>`; `water-off`; `las` | **Ingen** |
| Hubbens tidsautomationer | `HUB:440–445` | Som ovan | **Ingen** |
| Hubbens scheman | `HUB:421–438` | `sc.targets` är valfria id. Vid stopptid utförs `set(id,{on:false})` (425), och för ett lås betyder det upplåsning (`HA:132–133`) | **Ingen** |
| Hubbens scener | `HUB:144–151` | Patchar för valfri enhet och `ha.setAlarm(sc.alarm)` (148). `off` blir `alarm_disarm` (`HA:159–161`). `shared.customScenes` söks **först** (144), så en egen scen med id `hemma` eller `borta` ersätter den inbyggda | **Ingen** |
| Hubbens knappar | `HUB:319–332` `tryck` | `shared.buttons` leder till scener | **Ingen** |
| Hubbens närvarologik | `HUB:369–390` | Vid ”kom hem” körs scenen `hemma`. Larmet tas bort ur scenen bara om ingen `kanLarma` är hemma, men **patcharna körs ändå** (384) | **Ingen** (närvaron kommer från `hub_presence`, `M1:695–702`) |
| Hubbens automatiska låsning och dörrkoder | `HUB:277–281` och `HUB:493–514` | Låser igen. Skriver dörrkoder till Z-Wave (505) | Dörrkoder: endast ägaren skapar dem (`BASE:361`); utförandet saknar serverkontroll |
| Telefon med HA (icke-kritiskt) | `STORE:841–857`, `STORE:879–892` och `HA:102–157` | Ljus, värme, relä, port, ventil, media direkt mot HA. Behörigheten kontrolleras bara i klienten (`tillats`, `STORE:515–520`) | **Ingen**, servern ser det först i efterhand via `report_device_state` |
| Telefon med HA (lås, larm) | `STORE:845` och `STORE:930` | Går till servern (flöde A) innan HA anropas | Ja |

**Slutsats A/B:** I flöde B sker säkerhetskontrollen bara på två ställen:
1. vid skrivningen till `household_state`, där guard-triggern (`M2:41–54`, `M2:67–103`) avgör vem som får ändra automationer, scheman, scener och knappar;
2. i Home Assistant själv (dess token och användare, EJ VERIFIERAT).

Guard-triggern kontrollerar bara roll (`agare` eller `vuxen`), inte **innehållet**, och inte behörigheterna `las` eller `larm`. Att klientens kontroller fungerar (`tillats`, `fullBehorighet`) betyder inte att servern är säker. Den som har rollen `vuxen` kan skriva samma JSON direkt via PostgREST.

---

## 3. Skrivvägar

Kolumnerna: **Init** = initiativtagare. **Auth** = autentisering. **Medl.** = hur medlemskapet i hushållet kontrolleras. **Roll/beh.** = hur roll och behörighet kontrolleras. **S/K** = kontrollen sker på servern (S) eller bara i klienten (K). **SR** = service_role används. **RLS-förbi** = om RLS kan kringgås. **Ny kontroll vid utförande** = om enheten eller hubben kan agera utan ny serverkontroll. **Audit** = om operationen loggas.

### 3.1 RPC:er för klienten (SECURITY DEFINER, `grant execute … to authenticated`, `M1:788–820`)

| # | Funktion | Init | Auth | Medl. | Roll/beh. | S/K | SR | RLS-förbi | Ny kontroll vid utförande | Audit |
|---|---|---|---|---|---|---|---|---|---|---|
| W01 | `command_device` `M1:399–460` | Användare, AI, vägg, telefonautomation | JWT | `agir_member` (utgångstid) `M1:142–146` | `agir_authorize` `M1:251–289` | S | Nej | Definer (avsiktligt), egen kontroll | Ja, vid claim | Kritiska och nekade kommandon i `security_events` |
| W02 | `request_confirmation` `M1:371–396` | Användare | JWT | `agir_member` | `agir_authorize` / `_alarm`, 10 per minut | S | Nej | Definer | – | Nekade |
| W03 | `set_alarm_mode` `M1:463–505` | Användare, närvaroautomation | JWT | `agir_member` | `agir_authorize_alarm` `M1:295–333` | S | Nej | Definer | **Nej**: skriver bara `household_state.alarm` och en rad med status `succeeded`. Själva larmet i HA styrs av klienten efteråt (`STORE:930–933`) eller av hubbens egen logik | `alarm_disarmed` |
| W04 | `report_device_state` `M1:512–565` | Telefon | JWT | `agir_member` | Riktig enhet: `agare`/`vuxen` med behörighet, ingen aktiv hubb, aldrig `confirmed`. Demoenhet: `agir_authorize` på de fält som ändras | S | Nej | Definer | – | `state_report_rejected` |
| W05 | `claim_device_command` `M1:569–591` | Telefon som kör hushållet | JWT | `agir_member` | `agare`/`vuxen`, skaparen kontrolleras på nytt | S | Nej | Definer | Ja | Ja |
| W06 | `complete_device_command` `M1:593–604` | Telefon som kör hushållet | JWT | `agir_member` | Den som tog kommandot | S | Nej | Definer | – | Trigger `M1:769–780` |
| W07 | `create_household` `BASE:113–123` | Användare | JWT | – | – | S | Nej | Definer | – | `agir_audit_members` `M1:721–736` |
| W08 | `join_household` `M2:108–127` | Användare med kod | JWT | Inbjudningskod | **Ger alltid `vuxen` (124)** och standardbehörigheter (alla `true`, `BASE:249`) | S | Nej | Definer | – | `join_attempts` och medlemsaudit. Spärras på staging av `agir_r1_block_join` (ALTB:37–53) |
| W09 | `new_invite_code` `BASE:138–146` | Ägaren | JWT | `is_owner` | Ägaren | S | Nej | Definer | – | **Nej** |
| W10 | `set_member` `BASE:299–312` | Ägaren | JWT | `is_owner` | Ägaren; **behörigheter som saknas blir `true`** (308–310) | S | Nej | Definer | – | `agir_audit_members` |

### 3.2 Direkta tabellskrivningar under RLS (rollen authenticated)

| # | Tabell och operation | Policy | Vem | Kod i klienten | Audit |
|---|---|---|---|---|---|
| W11 | `household_state` INSERT/UPDATE (upsert) | `BASE:96–98` (alla medlemmar) och guard-triggern `M2:67–103` med `agir_state_key_allowed` `M2:41–54` | Alla medlemmar, begränsade per nyckel: `alarm`, `hubSeen` aldrig; `extra`, `haMap`, `place`, `hem` bara ägaren; **`automations`, `schedules`, `buttons`, `customScenes`, `autoNarvaro`, `region`, `simulera`: ägaren eller vuxen**; `comfort`, `ecoSank` kräver `varme`; övriga nycklar **alla** | `CLOUD:297–303` | Bara spärrade ändringar (`M2:57–62`). **Tillåtna ändringar av automationer och scener loggas inte** |
| W12 | `households` UPDATE | `BASE:90` `is_owner` | Ägaren | – | Nej |
| W13 | `household_members` UPDATE (`display_name`) och DELETE | `BASE:93–94`, kolumnrätt `BASE:250–251` | Den egna raden; ägaren tar bort andra | `CLOUD:150`, `CLOUD:208` | `agir_audit_members` |
| W14 | `member_presence` INSERT/UPDATE/DELETE | `BASE:419–431` | Varje medlem för sig själv | `narvaro.ts:43`, `55` | **Nej**. Används för avlarmning via närvaro (W03 och hubben) |
| W15 | `door_codes` INSERT/UPDATE | `BASE:361–362` | Ägaren | `CLOUD:177`, `202` | Nej (hubben loggar i `household_log`) |
| W16 | `device_history` INSERT | `BASE:404–417` (`user_id = self`) | Alla medlemmar | `ENH:157–165` | – (fri historik som kan förfalskas) |
| W17 | `room_photos` INSERT/UPDATE/DELETE | `BASE:100–103` | Medlemmar | `CLOUD:323–324` | Nej |
| W18 | `push_subscriptions` INSERT/DELETE | `BASE:105–107` | Den egna raden | `CLOUD:419–428` | Nej |
| W19 | `camera_events` UPDATE och lagringen `kameraklipp` | `BASE:207–234`, `223–231` | Medlemmar med kamerabehörighet | `dorr.ts:35`, `kamera.ts:145–146` | Nej |
| W20 | `realtime.messages` INSERT `dorr-<hh>` | `BASE:239–240` (`is_member`) | **Alla medlemmar** | `dorr.ts:41`, `61` | Nej |
| W21 | `realtime.messages` INSERT `kamera-<hh>` | `BASE:280–281` (`can_camera`) | Medlemmar med kamerabehörighet | `kamera.ts:171`, `258` | Nej |
| W22 | `leads` INSERT | `BASE:196–198` | **anon** | Webbplatsen | Nej (avsiktligt öppen) |
| W23 | `device_commands` och `device_state` direkt | Rättigheterna dras in, `M2:23–37` | Ingen klient | – | – |

### 3.3 agir-hub (edge function, service_role-klient `HUBFN:22`, token `x-agir-hub` `HUBFN:70–72`)

service_role används för att hubben saknar användar-JWT. Därför bygger allt på hubb-token. Den som har token får hubbens fulla rättigheter för det hushållet.

| # | Åtgärd | Rad | Skriver | Kontroll | Audit |
|---|---|---|---|---|---|
| W24 | `states` | `HUBFN:75–83` och `M1:654–670` | `device_state` som `confirmed`, `source='hub'` | Bara token. **Inget registerkrav på `device_id`** | Nej |
| W25 | `commands` | `HUBFN:84–88` och `M1:611–632` | `device_commands` får status `claimed` | Token, och servern kontrollerar skaparen på nytt | Ja |
| W26 | `ack` | `HUBFN:89–95` och `M1:634–651` | Status `succeeded`/`failed` | Token | Ja |
| W27 | `log` | `HUBFN:96–102` | `household_log` (högst 300 per dygn) | Token | Är själva loggen |
| W28 | `code_status` | `HUBFN:103–108` | `door_codes.status` | Token | Nej |
| W29 | `vecka` | `HUBFN:31–64`, `113` | `household_log` och anrop till agir-push | Token. Klienten anropar också med ägarens kopia av token (`CLOUD:192`, `242`) | Nej |
| W30 | `runner` | `HUBFN:121–126` och `M1:674–692` | `household_state.runner`, `hubSeen` | Token | Nej |
| R01 | GET | `HUBFN:114–120` | Ingen skrivning (verifierat i S2, D19–D21) | Token | – |

### 3.4 Hubbens lokala skrivvägar mot enheter (flöde B, ingen databas)

| # | Väg | Rad | Kan låsa upp | Kan larma av | Kan öppna port eller ventil |
|---|---|---|---|---|---|
| W31 | `set()` | `HUB:103–110` | – (primitiv) | – | – |
| W32 | `runAction plug-off:` | `HUB:211` | **Ja** (`plug-off:k1`) | – | Ja (relä, port) |
| W33 | `runAction on:` | `HUB:214` | Nej (`on:true` låser) | – | **Ja** (öppnar relä, port, ventil) |
| W34 | `applyScene` | `HUB:145–151` | **Ja** (patch `{on:false}`) | **Ja** (`alarm:'off'`) | Ja |
| W35 | Scheman | `HUB:421–438` | **Ja** (stopp ger `{on:false}`) | – | Ja |
| W36 | Knappar | `HUB:319–332` | Ja, via scen | Ja, via scen | Ja |
| W37 | Närvaro ”kom hem” och ”borta” | `HUB:369–390` | Ja, om scenen `hemma` har ersatts | Ja, om någon `kanLarma` är hemma | Ja |
| W38 | Dörrkoder till Z-Wave | `HUB:493–514` | Ger en kod till låset | – | – |
| W39 | `push()` och agir-push | `HUB:82–86` | – | – | – |

### 3.5 Telefonen som kör hushållet (STORE)

| # | Väg | Rad | Kontroll |
|---|---|---|---|
| W40 | `setDevice` / `setMany`, icke-kritiskt | `STORE:841–892` | Klientens `tillats` (`STORE:515–520`), och under `asSystem` alltid `true` (`STORE:395`, `STORE:506–509`). Servern ser det först via `report_device_state` |
| W41 | Upplåsning | `STORE:845`, `STORE:882` och `kritiskEnhet` | Servern (flöde A). Under `asSystem` blir kanalen `automation`, som nekas (`STORE:430`) |
| W42 | Larm | `STORE:927–934` och `larmViaServer` | Servern (flöde A) |
| W43 | `utforGodkant` | `STORE:454–457` | Utförs först efter `claim_device_command` |

**Antal granskade skrivvägar:** 43 (W01–W43) och 1 läsväg (R01).
**Antal granskade funktioner:**
- 31 databasfunktioner: 10 klient-RPC:er; 5 hubb-RPC:er; `agir_authorize`, `agir_authorize_alarm`, `agir_classify`, `agir_valid_patch`, `agir_consume_confirmation`, `agir_member`, `agir_sync_devices`, `agir_kind_from_entity`, `agir_hub_active`, `agir_log_security`, `agir_state_key_allowed`, `agir_log_state_blocked`, `is_member`, `is_owner`, `can_camera` och `kamera_aktiv`;
- 6 triggerfunktioner: `M1:708–780`, guard-triggern `M2:67–103` och `agir_r1_block_join` i ALTB;
- 1 edge function med 7 åtgärder och GET;
- hubbens 12 relevanta funktioner;
- klientens skrivställen i 6 filer.

---

## 4. Behörighetsmatris (som koden faktiskt beter sig)

`✓` = tillåtet. `B` = kräver serverns bekräftelse. `✗` = nekat på servern. `std` = tillåtet så länge behörigheten inte uttryckligen är satt till `false`, och standardvärdet är `true` (`BASE:249`, `BASE:308–310`, `M1:271–275`).

| Åtgärd | Ägare | Vuxen | Barn | Gäst | Ingen medlem / anon |
|---|---|---|---|---|---|
| Låsa upp i appen (W01) | B | B (`las` std) | B (`las` std) | B (`las` std) | ✗ |
| Låsa upp via vägg, röst eller telefonautomation | ✗ | ✗ | ✗ | ✗ | ✗ |
| **Låsa upp via hubbens automation, schema eller scen** | ✓ | **✓ även utan `las`** | ✗ (guard) | ✗ (guard) | ✗ |
| Larma av i appen (W03) | B | B (`larm` std) | B (`larm` std) | B (`larm` std) | ✗ |
| Larma av via närvaro (W03, kanalen `presence`) | ✓ utan B | ✓ utan B | ✗ | ✗ som anropare, **men räknas som ”hemma”** | ✗ |
| **Larma av via hubbens scen eller ”kom hem”** | ✓ | **✓ även utan `larm`** | ✗ (guard) | Utlöses av gästens närvaro om gästen har `larm` | ✗ |
| Port, grind, relä, ventil (W01, typer utan behörighet) | ✓ | ✓ | **✓** | **✓** | ✗ |
| Samma sak via vägg, röst eller automation | ✓ | ✓ | ✓ | ✓ | ✗ |
| Ändra automationer, scheman, scener, knappar | ✓ | ✓ | ✗ | ✗ | ✗ |
| Ändra `haMap`, `extra`, `place`, `hem` | ✓ | ✗ | ✗ | ✗ | ✗ |
| Ändra roller och behörigheter (W10) | ✓ | ✗ | ✗ | ✗ | ✗ |
| Läsa inbjudningskoden (`households.invite_code`) | ✓ | **✓** | **✓** | **✓** | ✗ |
| Gå med via kod (W08) | – | – | – | – | Inloggad användare får **vuxen** (om spärren saknas) |
| Läsa hubb-token | ✓ (`CLOUD:242`; ALTB:125 anger att läsrätten dras in i BG1, EJ VERIFIERAT i produktion) | ✗ | ✗ | ✗ | ✗ |
| Skicka dörrsignal (`dorr-`) | ✓ | ✓ | ✓ | ✓ | ✗ |

---

## 5. Kritiska scenarier

| # | Scenario | Utfall | Bevis | Bedömning |
|---|---|---|---|---|
| S1 | Gäst låser upp | **Nekas** om gästen har `las=false`. **Lyckas med bekräftelse** om `las` inte är satt (standard `true`). Via hubben: nekas, eftersom en gäst inte får skriva automationer | `M1:271–275`, `BASE:308–310`, `M2:47–48`, TEST 1 | Skyddet bygger på att ägaren aktivt tar bort `las` (H2) |
| S2 | Gäst larmar av | Samma som S1 för appen. **Indirekt:** en gäst med `larm` som markerar sig hemma räknas som `kanLarma`. Hubbens ”kom hem” larmar då av utan bekräftelse | `M1:323–327` (strider mot kommentaren `M1:293`), `M1:695–702`, `HUB:382–384` | M1 |
| S3 | anon ändrar enhetsstatus | **Nekas.** anon saknar EXECUTE (`M1:788–820`) och tabellrättigheter (`M2:23–37`) | – | OK. Undantag: `leads` (W22) |
| S4 | En medlem påverkar ett annat hushåll | **Nekas** i alla RPC:er (`agir_member(p_household, uid)`) och i RLS (`is_member(household_id)`). Hubb-token är bunden till sitt hushåll | TEST 10, `HUBFN:70–72` | OK |
| S5 | Klienten skickar kommandon direkt till databasen | **Nekas** (`M2:23–37`, TEST 5). **Men** en vuxen kan skriva `household_state.automations` med `plug-off:<lås>`, och hubben utför det | `M2:47–48`, `HUB:211` | **C1** |
| S6 | Klienten kringgår bekräftelsen | `command_device` och `set_alarm_mode` kräver bekräftelse på servern (`M1:283–287`, `M1:331`). **Kringgås** via hubbens automation, scen eller schema (C1) och via kanalen `presence` (M1) | – | C1, M1 |
| S7 | Hubben kör ett gammalt eller upprepat kommando | **Nekas från databasen:** `hub_claim_commands` låter gamla kommandon gå ut, kontrollerar på nytt och sätter `claimed` (`M1:611–632`). Hubben kontrollerar dessutom `expires_at` (`HUB:138`). Ett kommando som redan är uttaget levereras inte igen. **EJ VERIFIERAT:** omsändning på HTTP-nivå mot agir-hub med stulen token (W25 är dock idempotent på status) | TEST 9 | LOW (L6) |
| S8 | En automation låser upp utan bekräftelse | **Nekas** för telefonen (`STORE:430`, `M1:285–286`). **Lyckas** i hubben (W32–W37) | – | **C1** |
| S9 | Push skickar obehöriga kommandon | Källkoden till agir-push finns inte i förrådet. Funktionen är driftsatt med `verify_jwt=false`. Klienten (`CLOUD:416`, `439`) och hubben (`HUB:82–86`) anropar den. Inget i koden visar att push kan styra enheter (den skickar notiser) | – | **EJ VERIFIERAT** |
| S10 | En användare ändrar medlemskap eller roller | `set_member` och `new_invite_code`: bara ägaren. `household_members` UPDATE: bara `display_name` (kolumnrätt `BASE:250–251`). **Men** `join_household` ger `vuxen` till alla som har koden (W08), och koden kan läsas av gäster | `BASE:89`, `BASE:9`, `M2:124` | **H1** |
| S11 | Gränsen för antal anrop kringgås | Gränserna gäller per `auth.uid()`: `command_device` 30 per 10 s, `request_confirmation` 10 per minut, `join` 10 per 15 minuter. Flera konton ger flera kvoter. `set_alarm_mode` saknar egen gräns. Hubbens lokala vägar har ingen gräns | `M1:416–417`, `M1:371–396`, `M2:113–114` | H1 (join), L3 |

---

## 6. Fynd med risknivå

### CRITICAL

**C1. Hubben utför upplåsning, avlarmning och öppning av port eller ventil från hushållets konfiguration, utan serverkontroll.** *Bekräftat i koden.*

Kedjan:
1. En vuxen, också utan `las` eller `larm`, upsertar `household_state`, med nycklarna `automations`, `schedules`, `customScenes` eller `buttons`. Guard-triggern tillåter det (`M2:47–48`).
2. `agir_after_household_state` (`M1:708–718`) synkar registret.
3. Hubben hämtar `shared` (`HUBFN:114–120`).
4. Hubben utför något av följande:
   - `runAction('plug-off:k1')` blir `ha.setDevice('k1',{on:false})`, som blir `lock.unlock` (`HUB:211`, `HA:132–133`);
   - ett schema med `targets:['k1']` låser upp vid stopptid (`HUB:425`);
   - en egen scen `{alarm:'off'}` blir `alarm_disarm` (`HUB:148`, `HA:159–161`);
   - en egen scen med id `hemma` ersätter den inbyggda (`HUB:144`) och körs vid ”kom hem” med patcharna (`HUB:384`).

Det finns ingen bekräftelse, inget anrop till `agir_authorize` och ingen post i `security_events`, bara `household_log` via `hand()`. TEST 3 täcker bara gästen (TEST:139–160), inte en vuxen utan `las` och inte innehållet.

Detta motsäger R1:s uttalade regel ”automationer får aldrig låsa upp eller larma av” (`STORE:400–403`, `M1:285–286`). Regeln gäller bara när automationen körs i en telefon.

### HIGH

**H1. `join_household` ger `vuxen` och alla behörigheter till alla som har inbjudningskoden.** *Bekräftat.*
- Rollen sätts till `vuxen` (`M2:124`, `BASE:133`, `BASE:325`, och rollens standardvärde `BASE:17`). Behörigheterna blir `true` (`BASE:249`).
- Koden har sex hexadecimala tecken (`BASE:9`), cirka 16,7 miljoner kombinationer, och går aldrig ut.
- Alla medlemmar, gäster och barn inräknade, kan läsa den (`BASE:89`).
- Gränsen för försök gäller per konto (`M2:113–114`).
- En ny vuxen får omedelbart C1.

I dag stängs vägen av `agir_r1_block_join` (ALTB:37–53) och av indragen EXECUTE. Spärren finns bara i ett dokument, inte i någon migreringsfil, och tas bort ”i S2” (ALTB:56). Om spärren finns i produktion är EJ VERIFIERAT i denna granskning.

**H2. Behörigheter som inte anges blir `true` (fail-open).** *Bekräftat.*
- Kolumnens standardvärde ger alla sex behörigheter `true` (`BASE:249`).
- `set_member` gör `coalesce(…, true)` för varje nyckel som saknas (`BASE:308–310`).
- `agir_authorize` och `agir_authorize_alarm` läser `coalesce((perms->>…)::boolean, true)` (`M1:271–275`, `M1:309–310`).

En gäst som läggs till utan uttryckliga behörigheter får alltså `las` och `larm`. Det leder också till S2 (en gäst räknas som `kanLarma`).

**H3. Enhetstyper som inte kräver någon behörighet.** *Bekräftat.*
- `agir_classify` (`M1:212–230`) ger `perm = null` och `critical = false` för `window`, `blind`, `media`, `relay`, `plug`, `motion`, `button`, `leak` och `camera` (226).
- HA-domänerna `cover` och `switch` mappas till `blind` och `relay` (`M1:161–168`, `HA:264`), och `valve` till `leak`.

En garageport, grind eller vattenventil kan därför styras av barn och gäster, och via vägg, röst och automation, utan bekräftelse. I hubben gäller detsamma via `on:<id>` (`HUB:214`).

### MEDIUM

**M1. Avlarmning via närvaro bygger på närvaro som medlemmen själv rapporterar, och en gäst räknas.** *Bekräftat.*
- `member_presence` skrivs fritt av varje medlem för sig själv (`BASE:419–431`, `narvaro.ts:43`). Servern kontrollerar ingen geografi.
- `agir_authorize_alarm` räknar varje medlem med `larm` som är ”hemma” (`M1:323–327`), gäster inräknade, trots kommentaren i `M1:293`.
- Hubbens `kanLarma` (`M1:695–702`) gör likadant.

Följd: en vuxen med `larm` kan larma av utan bekräftelse genom att skriva sin närvaro. Hubben larmar av när en gäst med `larm` markerar sig hemma.

**M2. Hubb-token ger skrivrätt utan begränsning.** *Bekräftat.*
- `hub_report_states` skriver `confirmed=true` för valfritt `device_id` utan registerkontroll (`M1:654–670`). Med token kan man alltså visa en dörr som ”låst, bekräftat”.
- Token används också från klienten (`CLOUD:192`, `242`).
- Token roteras inte och har ingen utgångstid. EJ VERIFIERAT: om och var token roteras.

**M3. Telefonen med Home Assistant styr icke-kritiska enheter direkt.** *Bekräftat.*
- Behörigheten kontrolleras bara i klienten (`STORE:515–520`).
- Under `asSystem` hoppas kontrollen över helt (`STORE:506–509`).
- Servern ser ändringen först i efterhand (W04).

Säkerheten vilar på att HA-token bara finns hos betrodda vuxna. EJ VERIFIERAT: hur HA-token delas och lagras.

**M4. Kanalen `dorr-<hh>` är öppen för alla medlemmar.** *Bekräftat* (`BASE:239–240`).
- En gäst kan skicka falska `ring` och `svarat` (`dorr.ts:41`, `61`).
- Följden beror på klienten: missad ringning, falsk notis. EJ VERIFIERAT att det kan leda till styrning.

**M5. `kamera_aktiv` släpper igenom om värdet saknas.** *Bekräftat* (`BASE:441–444`, `coalesce(…, true)`; observerat i S2).
- Abonnemangsspärren ger åtkomst när uppgift saknas.

**M6. Guard-triggerns lista är tillåtande som standard.** *Bekräftat* (`M2:52`, `else true`).
- Nya och okända nycklar, och till exempel `husLage` och `local`, kan skrivas av alla medlemmar.
- Nycklar som hubben eller en framtida klientversion läser blir öppna automatiskt.

**M7. Luckor i spårbarheten.** *Bekräftat.*
- Hubbens lokala upplåsning och avlarmning loggas inte i `security_events`.
- Tillåtna ändringar av `automations`, `schedules`, `customScenes` och `buttons` loggas inte (`M2:57–62` loggar bara spärrade ändringar). Det går därför inte att se i efterhand vem som lade in en automation som låser upp.
- `new_invite_code` loggas inte.

### LOW

| # | Fynd | Bevis |
|---|---|---|
| L1 | `set_alarm_mode` kontrollerar inte längden på `p_idempotency_key` (`command_device` gör det) | `M1:463–505` |
| L2 | En låspatch utan `on` klassas som `op='set'` utan behörighet. Ofarligt, eftersom adaptern ignorerar den (`HA:132`) | `M1:221–224` |
| L3 | Gränserna för antal anrop gäller per konto. `set_alarm_mode` saknar egen gräns | `M1:416–417` |
| L4 | `agir_sync_devices` uppdaterar bara `ha_entity` vid konflikt, inte `kind`. Mildras av att domänerna `lock` och `alarm_control_panel` styr klassningen | `M1:196–198`, `M1:216` |
| L5 | `device_history` kan förfalskas av medlemmar (fri INSERT) | `BASE:404–417` |
| L6 | Hubben kontrollerar utgångstiden mot sin egen klocka. Servern låter dock redan gamla kommandon gå ut vid uttaget | `HUB:138`, `M1:611–632` |

**Antal per nivå:** CRITICAL 1 · HIGH 3 · MEDIUM 7 · LOW 6.

---

## 7. Bekräftat eller osäkert

**Bekräftat i koden:**
- C1, H1–H3, M1–M7 och L1–L6 enligt radnumren ovan;
- flöde A:s kontroller (avsnitt 2.1);
- att klienten inte kan skriva direkt i `device_commands` och `device_state`;
- att det andra hushållet är isolerat.

**EJ VERIFIERAT:**
1. Källkoden till agir-push (inte i förrådet): autentisering, om något annat än notiser kan utlösas, och åtkomstkontroll per mottagare.
2. Källkoden till agir-turn (inte i förrådet), som anropas från `kamera.ts:16`.
3. Om `agir_r1_block_join` finns och är aktiv i produktion. Denna granskning har inte kontaktat någon miljö.
4. Hur Home Assistant är konfigurerat: användare och tokens, om entiteterna för lås och larm kräver PIN, och vilka `cover` och `switch` som är portar.
5. Hubbens tilläggsalternativ (lokal `MAP`, `HUB:31`, `520`) i installerade hubbar.
6. Vilken version av hubben som körs i fält (förrådet har v1.1.0).
7. Hur hubb-token roteras.
8. Om realtidsklientens hantering av `dorr-` kan leda till styrning.

---

## 8. Vad som behöver kontrollerade tester på staging

Alla tester körs med ett låtsashushåll, **utan riktiga lås, larm eller pushmottagare**. Hubbtesterna körs med en Home Assistant-mock eller en torrkörning.

1. En vuxen med `las=false` och `larm=false` upsertar `automations`, `schedules`, `customScenes` och `buttons` med `plug-off:<lås>`, `alarm:'off'` och en egen scen `hemma`. Förväntat i dag: tillåtet (bekräftar C1:s databasdel).
2. Samma sak som gäst och som barn. Förväntat: nekas och loggas.
3. Läs `households.invite_code` som gäst. Förväntat i dag: läsbar (H1).
4. `set_member` utan `p_perms`, och sedan `request_confirmation` för upplåsning som gäst. Förväntat i dag: `confirm`, inte `deny` (H2).
5. `command_device` för en `relay`, `blind` eller `leak` som gäst via kanalerna `voice` och `automation`. Förväntat i dag: `allow` (H3).
6. En gäst med `larm` skriver `member_presence.hemma=true`, och sedan anropar en vuxen `set_alarm_mode('off', presence)`. Förväntat i dag: `allow` (M1).
7. `hub_report_states` med ett `device_id` som inte finns i registret. Förväntat i dag: accepteras (M2).
8. En gäst skriver `husLage` och en okänd nyckel i `household_state`. Förväntat i dag: tillåtet (M6).
9. Hubbens logik i flöde B: kör `hub/main.ts` mot en HA-mock med `shared` från test 1 och kontrollera att `lock.unlock` och `alarm_disarm` anropas. **Detta kan inte testas mot riktiga enheter.**

---

## 9. Rekommenderad testordning för S3.2–S3.5

| Steg | Innehåll | Förutsättning |
|---|---|---|
| **S3.2** Läsande och nekande tester (inga fysiska effekter) | Test 2, 3 och 8 ovan; isolering mellan hushåll; att anon nekas; att direkt skrivning i `device_commands` och `device_state` nekas; omsändning av uttagna kommandon (TEST 9-mönstret) | Kan köras nu |
| **S3.3** Behörighetsmatrisen på servern | Test 1, 4, 5 och 6 i ett låtsashushåll med demoenheter; varje cell i avsnitt 4 med nekat eller tillåtet utfall och spår i `security_events` | Ägaren beslutar om H2 och H3 (åtgärda eller acceptera) så att det förväntade utfallet är fastlagt |
| **S3.4** Hubbens flöde B mot HA-mock | Test 9; ersatt scen `hemma`; schema som stängs av på ett lås; `plug-off` | **C1 åtgärdat först**, till exempel så att hubben hoppar över lås, larm, port och ventil i lokala vägar, eller kontrollerar mot servern med en ny RPC och kanalen `automation`. Annars dokumenterar testet bara den kända bristen |
| **S3.5** Inbjudan, gränser för antal anrop och återinförande av join | Kodens livslängd; att gäster inte kan läsa koden; roll vid join (`gast` eller `barn` som standard); gränser per hushåll och IP-adress; M2 (hubb-token) | **H1 åtgärdat** innan `agir_r1_block_join` tas bort |

---

## 10. Slutsats och rekommendation

**S3 kan gå vidare till kontrollerade tester bara för S3.2**, alltså läsande och nekande tester utan fysiska effekter.

**Skrivtester av lås, larm och hubbens automationer (S3.3–S3.5) bör vänta** tills
- C1 är åtgärdat, eftersom hubben går förbi hela R1-modellen för upplåsning och avlarmning;
- H1 och H2 är åtgärdade eller skriftligt riskaccepterade av ägaren.

H3, M1 och M7 bör åtgärdas i samma omgång, eftersom de påverkar vilka utfall testerna ska förvänta sig.
