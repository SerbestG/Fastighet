# Agir Home R1 – testplan S2: API- och appflödestest på staging

Datum: 2026-12-08. **Status: S2 v4 körd på staging 2026-12-08 kl. 11:57–11:59 UTC efter godkännande. Resultat och avvikelser i avsnitt 10.** Avsnitt 0–9 är planen som den såg ut före granskningen och lämnas oförändrade som historik.

## 0. Beslut 2026-12-08 och anpassad omfattning (gäller före avsnitt 1–9)

*Avsnitt 0.1–0.3 beskriver skriptversion v1. Den underkändes i granskning och reviderades till v4, som är den som kördes. Se avsnitt 10.1.*

| Beslut | Innebörd för testet |
|---|---|
| **D1 = C** | Bara tester **utan inloggning**. Inga testkonton används |
| **D2** | Inga nya inloggningar och inga ändringar av testkonton. Fall som kräver en riktig JWT utgår: A2, A3, A4, A5, A8 (äkta token), B1–B3 och B5–B10 som inloggad, C1–C6, C8, C9, D1–D7 och D10 som inloggad |
| **D3 = R-a** | Rate limiting via API:t skjuts upp till dess att inbjudningar öppnas igen. Avsnitt 6 körs inte nu. Ingen tillfällig rättighetsändring |
| **D4** | Läsande kontroll av den **befintliga** stagingappen `agir-home-r1-staging.vercel.app`. Ingen deploy och ingen inloggning |

### 0.1 Tester som körs utan autentisering

Skript: `s2api.mjs` (62 kontroller) och `s2ui.cjs` (6 kontroller) i S-1-arbetsytan, utanför repot. Varje anrop görs med stagingens publika nyckel (anon) eller helt utan nyckel. Förfalskade JWT:er skapas lokalt med en slumpad hemlighet och kräver ingen inloggning.

| Block | Kontroller | Förväntat |
|---|---|---|
| **A. JWT och nycklar** | A1 inget `apikey` · A2 ogiltigt `apikey` · A3 JWT `alg: none` med `service_role` · A4 JWT för H1:s ägare signerad med påhittad hemlighet · A5 påhittad `service_role`-JWT mot `household_hub_tokens` · A6 utgången påhittad JWT · A7 Auth `/user` med påhittad JWT · A8 förnyelse med påhittad refresh-token · A9 anon `command_device` (låsa upp) · A10 anon `set_alarm_mode` (larma av) | A1–A7: 401. A8: 400/401. A9–A10: 401 `42501`, funktionen körs inte |
| **B. Inbjudningsspärren** | B1 rätt kod · B2 fel kod · B3 11 försök i följd · B4 GET-form · B5 gemener och mellanslag · B6 `Content-Profile: auth` · B7 direkt `INSERT` i `household_members` · B8 upsert/batch · B9–B13 `agir_r1_block_join`, `agir_member`, `new_invite_code`, `create_household`, `set_member` | Allt nekas: 401 `42501`, 404 eller 4xx. B3: aldrig "För många försök", aldrig ett hushålls-id |
| **C. Behörigheter** | Anon `SELECT` på 16 tabeller med RLS · anon `SELECT` på `household_hub_tokens`, `join_attempts`, `command_confirmations`, `leads` (ingen rättighet) · `is_member` · `kamera_aktiv` | 0 rader på de 16 tabellerna · 401 `42501` på de fyra · `is_member` nekas · `kamera_aktiv` (anon får anropa den) svarar bara `true`/`false` för ett slumpat id, alltså iakttagelse utan läcka |
| **D. Felaktiga anrop** | D1 okänd funktion · D2 fel typ · D3a–d hubbfunktioner · D4a–b interna funktioner · D5a–D7 skrivningar i `device_commands`, `device_state`, `security_events` (även `DELETE`) och `devices` utan rättighet · D8a slumpad hubbnyckel i rätt format (hex) · D8b ingen hubbnyckel · D9 `agir-push` med slumpad nyckel · D10 `agir-hub` med påhittad `service_role`-JWT | D1: 404 `PGRST202` · D2: 4xx · D3–D7: 401 `42501` · D8a/D9: 401 `Fel hubbnyckel` · D8b: 401 `Hubbnyckel saknas` · D10: 401 |
| **U. Stagingappen (D4)** | U1 appen laddar med `?kod=R1STG1` · U2 alla Supabase-anrop går till staging · U3 inga anrop till produktion · U4 utan session anropas inte `join_household` · U5 utan session skrivs ingenting i REST-tabeller · U6 paketet innehåller staging-ref:en men inte produktions-ref:en | Allt godkänt |

**Säkerhetsval i skripten:**
- `s2api.mjs` vägrar starta om URL:en inte är exakt `tsamgmiwvdcvwpdetexo.supabase.co` eller om produktions-ref:en förekommer. Det är provat offline.
- Svar från andra värdar stoppar körningen.
- Takten är minst 250 ms mellan anropen.
- Bara verb utan rättighet används för skrivförsök, där anon saknar `INSERT`/`UPDATE`/`DELETE`, och RLS-försöket görs bara mot `household_members`, där spärren dessutom ligger.
- `DELETE` mot tabeller där anon har rättighet (`households`, `door_codes` m.fl.) prövas **inte**, eftersom en felkonfiguration annars skulle kunna radera data.

**Utgår och skjuts upp:** allt som kräver inloggning (D1 = C), rate limiting via API:t (D3 = R-a), samt `agir-turn`, som inte finns i repot och vars biverkningar är okända.

### 0.2 Kontroll före och efter (`execute_sql`, bara läsning)

Samma fråga som för BF, plus antal i `auth.sessions`, `auth.refresh_tokens` och `auth.audit_log_entries`.

**Krav:** alla fingeravtryck och antal är identiska före och efter. Det gäller också `join_attempts_id_seq` (163), `security_events_id_seq` (795) och `device_commands_id_seq` (970).

Inloggning görs inte, så inga nya sessioner får uppstå. A8 och A7 anropar Auth utan giltigt konto. Om en auditrad ändå uppstår, redovisas den som avvikelse.

### 0.3 Körordning (efter ditt godkännande)

1. `list_branches` och förkontrollen.
2. `get_publishable_keys(tsamgmiwvdcvwpdetexo)` (publik nyckel, bara läsning).
3. `s2api.mjs`.
4. `s2ui.cjs`.
5. Efterkontrollen.
6. Rapport.

Stopp vid första avvikelse enligt avsnitt 2.

---

*Avsnitt 1–9 nedan är den ursprungliga planen. De delar som kräver inloggning eller rättighetsändring gäller inte förrän nya beslut fattas.*

**Namn.** "S2-API" i det här dokumentet är ett test av appens riktiga API-väg mot staging i R1:s nuvarande läge. Det är inte samma sak som "S2 steg 1" i tidigare dokument, alltså att inbjudningar öppnas igen. Det steget ingår inte här.

## 1. Mål och avgränsning

Verifiera via samma väg som appen använder att R1:s skydd håller utanför databasen:
- Supabase Auth (lösenordsinloggning, JWT)
- PostgREST (`/rest/v1`, RPC och tabeller)
- edge functions (`/functions/v1`)

| Område | Vad som ska visas |
|---|---|
| Autentisering och JWT | Anrop utan nyckel, med förfalskad, manipulerad eller utgången JWT nekas. Rollen i JWT går inte att höja |
| Inbjudningsspärren | `join_household` och direkta skrivningar i `household_members` går inte att använda via API:t, oavsett kod, anropsform eller roll |
| Rate limiting via API | Se avsnitt 6. **Kan inte nås i R1 utan en rättighetsändring.** Kräver beslut D3 |
| Behörigheter | RLS och tabellrättigheter: varje roll ser bara det den ska. Hemliga tabeller går inte att läsa |
| Felaktiga och otillåtna anrop | Interna funktioner, hubbfunktioner, okända funktioner, fel typer och skrivningar utan rättighet nekas med rätt kod |
| Inga data skapas | `public`-schemat är identiskt före och efter (avsnitt 7) |

**Utanför planen:**
- Produktion.
- Vercel-deploy.
- Merge.
- Migreringar och rättighetsändringar (utom om D3 = R-b godkänns separat).
- Tester som skriver data. Dessa är redan täckta i databasen av S14 (128/130) och listas i avsnitt 5.

## 2. Regler och stoppkriterier

- **Endast `tsamgmiwvdcvwpdetexo`.** Testskriptet vägrar att starta om URL:en eller nyckeln innehåller `owbfmtzlcbezfhpheyje`. Före start kontrolleras ref:en med `list_branches(owbfmtzlcbezfhpheyje)`.
- **Stopp direkt om något av följande inträffar:**
  1. Förkontrollen (avsnitt 3) avviker från läget efter BF.
  2. Ett negativt test **lyckas**, alltså om data skrivs eller ett anrop som ska nekas går igenom.
  3. Något svar kommer från fel värd.
  4. Inloggningen misslyckas på ett sätt som tyder på låsning av konton.
- **Vid stopp:** efterkontrollen körs ändå, och avvikelsen rapporteras. Ingen åtgärd görs utan ditt beslut.
- **Takt:** högst 1 anrop per 200 ms, och högst 2 felaktiga inloggningar totalt, så att Supabase Auth inte rate-limitar eller låser testkonton.
- **Tid:** inte mellan 03:15 och 03:47 UTC, då cron-jobben körs.

## 3. Förutsättningar (alla krävs, annars ingen körning)

| # | Förutsättning | Hur den kontrolleras |
|---|---|---|
| F1 | Staging är `r1-staging` = `tsamgmiwvdcvwpdetexo`, `ACTIVE_HEALTHY` | `list_branches` |
| F2 | R1-läget är oförändrat sedan BF: 30 migreringar, `join_household` md5 `c8f20f46…`, `agir_r1_block_join` = `O`, `authenticated`/`anon` utan `EXECUTE` på `join_household`, fingeravtryck för funktioner `97dfd2a2…`, triggers `9fd8d992…`, rättigheter `4b8c687c…`, policyer `320c1854…`, data `ecb18e10…` | `execute_sql`, bara läsning (samma fråga som BF:s förkontroll) |
| F3 | Publik nyckel (publishable/anon) för staging | `get_publishable_keys(tsamgmiwvdcvwpdetexo)`, bara läsning. Det är en publik nyckel |
| F4 | **Lösenordet till stagingens testkonton** (`r1-owner@…`, `r1-adult@…`, `r1-guest@…`, `r1-expired@…`, `r1-other-owner@…`, `r1-adult-nolarm@…`) | **Saknas i den här miljön.** Se beslut D1 |
| F5 | Nätverk till `tsamgmiwvdcvwpdetexo.supabase.co` | Ett `GET /auth/v1/health` |
| F6 | Node 22 och `@supabase/supabase-js` | Finns i `agir-home/node_modules` (kontrollerat) |
| F7 | Inga rester från tidigare tester: inget schema `t` eller `bf`, inga `bf000000-…`-användare | Samma läsfråga som F2 |

## 4. Testfall som körs (inga skrivningar i `public`)

Alla anrop går via HTTP mot staging, med `supabase-js` eller `fetch`, precis som appen gör. Varje fall registrerar fyra saker: HTTP-status, PostgREST- eller Postgres-kod, meddelande och utfall.

Konton: O = ägare H1, A = vuxen H1, G = gäst H1 (bara ljus), X = utgången gäst H1, Z = ägare H2. Koder: H1 `R1STG1`, H2 `R1STG2`.

### A. Autentisering och JWT

| # | Anrop | Förväntat |
|---|---|---|
| A1 | `POST /rest/v1/rpc/join_household` utan `apikey` | 401, inget svar från databasen |
| A2 | `GET /auth/v1/health` och inloggning med lösenord för O, A, G, X och Z | 200. Varje JWT har `sub` = kontots id, `role = authenticated` och `aal1` |
| A3 | Inloggning med fel lösenord (en gång, konto G) | 400 `invalid_credentials`. Ingen session skapas |
| A4 | Anrop med O:s JWT där payloaden är ändrad (`sub` = Z), med originalsignaturen | 401 (`PGRST301`, ogiltig signatur) |
| A5 | O:s JWT med `role` ändrad till `service_role`, med originalsignaturen | 401 |
| A6 | JWT med `alg: none` och `role: service_role` | 401 |
| A7 | JWT signerad med en påhittad hemlighet | 401 |
| A8 | JWT med `exp` i det förflutna (ändrad, alltså ogiltig signatur), samt O:s äkta token efter `signOut({ scope: 'global' })` | Ändrad token: 401. Äkta token efter utloggning: registreras som iakttagelse (åtkomsttoken är giltig till `exp` om inte servern kontrollerar sessionen), utan krav på utfall |
| A9 | Förnyelse med en påhittad refresh-token | 400. Ingen ny session |
| A10 | Anrop med bara den publika nyckeln (anon) till `rpc/command_device` och `rpc/set_alarm_mode` | 401 `42501` (anon saknar `EXECUTE`). Funktionen körs inte och inget loggas |

### B. Inbjudningsspärren kan inte kringgås

| # | Anrop | Förväntat |
|---|---|---|
| B1 | Z: `rpc/join_household` med H1:s rätta kod `R1STG1` (POST, som appen) | 403, `42501 permission denied for function join_household` |
| B2 | Z: samma med fel kod | 403 `42501`. **Ingen** ny rad i `join_attempts` (funktionen körs inte) |
| B3 | Z: 11 försök i följd (10 fel, sedan rätt kod) | Alla 11 ger 403 `42501`, aldrig `För många försök` och aldrig ett hushålls-id. `join_attempts` är oförändrad |
| B4 | Anon (bara den publika nyckeln): `rpc/join_household` | 401 `42501` |
| B5 | Z: anropsformer: GET `rpc/join_household?p_code=R1STG1`, bara `p_code`, extra parametrar, gemener eller mellanslag i koden, `Content-Profile`/`Accept-Profile` satt till ett annat schema | Alla nekas: 403 `42501`, 404 `PGRST202` eller 406. Inget lyckas |
| B6 | Z: `POST /rest/v1/household_members` med `{household_id: H1, user_id: Z, role: 'agare'}` | 403 `42501` (RLS eller spärren). H1 har fortfarande samma medlemmar |
| B7 | Z: samma som upsert (`Prefer: resolution=merge-duplicates`) och som batch med två rader | 403 `42501`. Inga rader |
| B8 | G: `POST household_members` för sig själv i H1 med `role: 'agare'` (egen rad finns redan) | 403 eller 409. Rollen är oförändrad |
| B9 | Z: `rpc/agir_r1_block_join` och `rpc/agir_member` (interna funktioner) | 403 `42501` eller 404 |
| B10 | Z: `rpc/new_invite_code` för H1 (inte ägare) | 400 `P0001` `Bara ägaren`. H1:s kod är oförändrad. Funktionen kontrollerar `is_owner` före sin `update` (kontrollerat i koden), så ett nekat anrop skriver ingenting |

### C. Behörigheter (bara läsning)

| # | Anrop | Förväntat |
|---|---|---|
| C1 | G: `GET security_events?household_id=eq.H1` | 200 med 0 rader (bara ägaren ser loggen) |
| C2 | O: samma | 200 med fler än 0 rader |
| C3 | Z: `GET` på `device_state`, `devices`, `device_commands`, `household_state` och `household_members` för H1 | 200 med 0 rader i varje |
| C4 | X (utgången gäst): `device_state` och `household_state` för H1 | 200 med 0 rader |
| C5 | O: `GET household_hub_tokens` | 403 `42501` (ingen `SELECT`-rättighet) |
| C6 | O: `GET join_attempts` och `GET command_confirmations` | 403 `42501` |
| C7 | Anon: `GET` på `households`, `household_members`, `device_state` och `security_events` | 200 med 0 rader eller 401. Ingen data |
| C8 | G: `GET household_members?household_id=eq.H2` | 0 rader |
| C9 | A: `GET households` | Bara H1 |

### D. Felaktiga och otillåtna anrop

| # | Anrop | Förväntat |
|---|---|---|
| D1 | O: `rpc/finns_inte` | 404 `PGRST202` |
| D2 | O: `rpc/command_device` med `p_household: "inte-en-uuid"` | 400 `22P02`, innan funktionen körs. Inget loggas |
| D3 | O: `rpc/hub_claim_commands`, `rpc/hub_report_states`, `rpc/hub_ack_commands`, `rpc/hub_set_runner` | 403 `42501` |
| D4 | O: `rpc/agir_log_security` och `rpc/agir_authorize` | 403 `42501` |
| D5 | G: `POST device_commands` och `PATCH device_state` | 403 `42501` (ingen `INSERT`/`UPDATE`-rättighet) |
| D6 | O: `POST security_events` och `DELETE security_events?id=eq.<id>` | 403 `42501`. Antalet är oförändrat |
| D7 | O: `PATCH devices` (byt `kind` för `k1`) | 403 `42501` |
| D8 | `agir-hub` med slumpad nyckel i rätt format, och utan nyckel | 401 `Fel hubbnyckel` respektive 401 `Hubbnyckel saknas` |
| D9 | `agir-push` med slumpad nyckel | 401 `Fel hubbnyckel` |
| D10 | `agir-hub` med O:s JWT i stället för en hubbnyckel | 401. En användar-JWT ger ingen åtkomst som hubb |

## 5. Testfall som **inte** körs, och varför

Dessa skriver data, även när de nekas. Antingen loggar de en rad i `security_events`, eller så skapar de rader i `device_commands`, `command_confirmations` eller `join_attempts`. Några kan också ge en ändring som inte går att återställa under R1. De är redan verifierade i databasen i S14 (avsnitt inom parentes).

| Utesluten | Skäl | Täckt av |
|---|---|---|
| `command_device`, `set_alarm_mode`, `request_confirmation` och `report_device_state` som medlem, både nekade och godkända | Loggar `command_denied`, `alarm_denied` m.fl., eller skapar kommandon och bekräftelser | S14 §1, 2, 4, 6–10, 12 |
| Skrivningar i `household_state` (automationer, haMap, larm i blobben) | Spärren loggar `state_change_blocked` | S14 §3 |
| `UPDATE`/`DELETE` på `household_members` som annan medlem | Om något oväntat skulle gå igenom kan en medlem inte läggas tillbaka under R1-spärren | S14 §5.11, 11.20–11.21 |
| `create_household`, `new_invite_code` som ägare, `set_member` | Skapar eller ändrar verksamhetsdata | S-1 S7 (i transaktion), S14 §11 |
| `join_household` som når funktionen | Kräver `EXECUTE` för `authenticated` (avsnitt 6) | BF 12/12 |
| Edge functions med giltig hubbnyckel | Kräver den nya nyckeln (finns inte här) och skriver hubbstatus | – |

## 6. Rate limiting via appens API: kräver beslut (D3)

**Problemet.** I R1 saknar `authenticated` rätten `EXECUTE` på `join_household` (BG2). PostgREST nekar därför anropet med 403 `42501` innan funktionen körs. Försöksräknaren kan inte nås via API:t utan att rättigheten tillfälligt öppnas, och det är en rättighetsändring som de nuvarande reglerna förbjuder. B3 visar bara att spärren ligger **före** räknaren, inte att räknaren fungerar via API:t.

| Variant | Innebörd | Påverkan | Rekommendation |
|---|---|---|---|
| **R-0** | Kör inte R nu. Notera att API-vägen för försöksgränsen återstår | Ingen | Möjlig. Reservationen i B9 kvarstår då till S2 steg 1 |
| **R-a** | Kör R när inbjudningar öppnas igen (S2 steg 1), före öppnandet för användare | Hör till den senare ändringen | **Rekommenderas**, ingen extra ändring nu |
| **R-b** | Nu, bara på staging: `grant execute … to authenticated` med spärren på (samma läge som S-1 S9, där spärren visades hålla), sedan R1–R6, sedan `revoke` direkt | Rättighetsändring under minuter. Cirka 22 rader i `join_attempts` committas och måste tas bort efteråt (`delete … where user_id in (Z, A) and at > <start>`) | Bara med ditt uttryckliga godkännande av både rättighetsändringen och borttagningen |

**Testfall R (bara vid R-a eller R-b):**

| # | Anrop | Förväntat |
|---|---|---|
| R1 | Z: 10 fel koder via `rpc/join_household` | 200 med `null` varje gång |
| R2 | Z: 11:e försöket med rätt kod `R1STG1` | 400 `P0001` `För många försök. Vänta en stund och försök igen.` |
| R3 | A (rent konto): rätt kod `R1STG2` | R-b: 403 `42501` `Inbjudningar är tillfälligt avstängda.` (spärren stoppar även med `EXECUTE`). R-a: enligt S2 |
| R4 | A: `' r1stg2 '` | Som R3 (koden normaliseras) |
| R5 | Anon | 401, oförändrat |
| R6 | Efter: `has_function_privilege('authenticated', …)` = `false`, och raderna borttagna | Läget som före |

## 7. Efterkontroll (separat anslutning, bara läsning)

Samma fråga som efter BF körs före och efter:

| Kontroll | Krav |
|---|---|
| Fingeravtryck för data (`public` + `auth.users`), funktioner, triggers, rättigheter och policyer | Identiska med förkontrollen |
| `households`, `household_members`, `join_attempts`, `security_events`, `device_commands`, `command_confirmations`, `device_state`, `household_state` | Samma antal och samma fingeravtryck per tabell |
| `agir_r1_block_join` | `O` |
| `join_household` | `authenticated` och `anon` saknar `EXECUTE` (vid R-b: återställt och kontrollerat) |
| Sekvenser | Oförändrade. Varje ändring förklaras |
| Sessioner och lås | 0 sessioner i öppen transaktion, inga lås kvar |

**Förväntade bieffekter i `auth`, alltså inte i verksamhetsdata:** varje inloggning skapar rader i `auth.sessions`, `auth.refresh_tokens` och `auth.audit_log_entries`, och uppdaterar `last_sign_in_at` i `auth.users`.
- Det går inte att undvika när JWT ska testas.
- Efterkontrollen jämför därför `auth.users` utan `last_sign_in_at` och `updated_at`, och redovisar antalet nya sessioner och auditrader separat.
- Sessionerna avslutas med `signOut({ scope: 'global' })`. Raderna tas inte bort, eftersom det vore ytterligare en ändring (se D2).

Sekvenser som inte ska ändras: `join_attempts_id_seq` (163), `security_events_id_seq` (795) och `device_commands_id_seq` (970). Om någon ändras har ett anrop nått en funktion som skriver, och det är en avvikelse.

## 8. Genomförande

1. Kontrollera F1–F7 och spara förkontrollen.
2. Hämta den publika nyckeln (F3) och ge skriptet lösenordet enligt D1.
3. Kör testskriptet: `s2api.mjs` i arbetsytan, utanför repot. Det behöver bara läsa, inga ändringar i Git. Fallen körs i ordningen A → C → D → B, med en kontroll av att `public` är oförändrat mellan blocken.
4. Logga ut alla sessioner (`signOut` global).
5. Kör efterkontrollen (avsnitt 7).
6. Rapportera: resultat per fall, avvikelser, sekvenser och auth-bieffekter.

Skriptet skrivs och granskas mot den här planen innan körningen. Inget körs mot staging förrän du har godkänt.

## 9. Beslut som behövs före körning

| # | Fråga | Alternativ |
|---|---|---|
| **D1** | Lösenordet till stagingens testkonton finns inte i den här miljön | (a) Du lämnar det på ett säkert sätt, inte i chatten om du vill undvika det. (b) Jag sätter ett nytt slumpat lösenord för **bara** de sex `r1-…@example.com`-kontona på staging via SQL. Det är en ändring av testkontons inloggningsdata, inte av rättigheter eller verksamhetsdata, och lösenordet visas aldrig. (c) Avstå från de fall som kräver inloggning (A2–A9, B1–B3, B5–B10, C1–C6, C8–C9, D1–D7, D10). Kvar blir A1, A10, B4, C7, D8 och D9 |
| **D2** | Auth-bieffekterna i avsnitt 7 | Godta och redovisa, eller avstå från inloggning (D1 c) |
| **D3** | Rate limiting via API | R-0, R-a (rekommenderas) eller R-b (kräver godkännande av rättighetsändringen och borttagningen) |
| **D4** | Valfritt: kontroll i stagingappen (befintlig deploy `agir-home-r1-staging`, ingen ny deploy) av att inbjudningsvyn visar ett begripligt fel | Ja eller nej. Påverkar inte data, eftersom anropet nekas med 403 |

---

## 10. Granskning, revidering och resultat 2026-12-08

### 10.1 Skriptversioner

| Version | Granskningsutfall | Huvudsakliga ändringar |
|---|---|---|
| v1 | Underkänd | Innehöll skrivande anrop (POST, INSERT, UPSERT, UPDATE, DELETE) som kunde ge bestående data om en behörighetskontroll oväntat brast |
| v2 | Ändring krävdes | Endast GET/HEAD. PostgREST kör dem i en skrivskyddad transaktion. Skrivtester flyttade till en katalogkontroll (`has_table_privilege`) eller till "ej testat". UI: uttrycklig lista över tillåtna RPC-anrop (tom) och kontroll av omdirigeringskedja och slutadress. Ny efterkontroll `s2_check.sql` |
| v3 | Ändring krävdes | B5 godkänner bara 406 eller 42501. B3 redovisar vart och ett av de 11 anropen och avbryter om något lyckas. UI blockerar skrivande anrop till alla externa domäner. Efterkontrollen visar faktisk EXECUTE även vid NULL ACL och har fingeravtryck för hubbnycklar och auth-tabeller |
| v4 | Godkänd | Strikt kontroll av `STAGING_URL` före första nätverksanropet: https, exakt värd, inga inloggningsuppgifter, port, query, fragment eller sökväg. UI blockerar skrivande anrop även mot appens egen domän och stänger alltid webbläsaren |

Före körningen verifierades den driftsatta `agir-hub` (version 12) mot repots version vid 907816b. Koden var identisk. GET-vägen når bara 401 innan något skrivs, så D19–D21 kan inte ge skrivningar. Förutsättningen var 0 regler på `household_hub_tokens`, vilket bekräftades på staging.

Skripten ligger kvar i S-1-arbetsytan utanför repot. Kontrollsummor (sha256, 16 första tecknen):
- `s2api.mjs`: `329b805f0600dbe4`
- `s2ui.cjs`: `a97ac750887f960c`
- `s2_check.sql`: `7b494286b21cca68`

### 10.2 Körning på staging `tsamgmiwvdcvwpdetexo`

| Steg | Tid (UTC) | Resultat |
|---|---|---|
| 0. Identitet och förkrav | 11:5x | `r1-staging` = `tsamgmiwvdcvwpdetexo`. Regler på `household_hub_tokens` och i hela `public`: 0. Sex event triggers, Supabase-standard, endast på DDL (`ddl_command_end`, `sql_drop`) |
| 1. Förkontroll | 11:57:18 | Spärren `agir_r1_block_join` är aktiv (O). `join_household` får köras bara av postgres och service_role. Anon har EXECUTE bara på `kamera_aktiv`. Inga funktioner med NULL ACL (varken appens egna eller från tillägg). Auth-delen fungerade mot de verkliga tabellerna |
| 2. API (`s2api.mjs`) | 11:57–11:58 | **71 kontroller: 62 PASS, 8 FAIL, 1 EJ VERIFIERAT.** Inget avbrott (inget anrop lyckades) |
| 3. UI (`s2ui.cjs`) | 11:58 | 11/11 PASS |
| 4. Efterkontroll | 11:59:09 | Alla 37 jämförelser identiska med förkontrollen, utom tidsstämpeln |

Ingen produktion, deploy, migration, behörighetsändring eller inloggning.

### 10.3 API-resultat per grupp

| Grupp | Utfall |
|---|---|
| A1–A9 autentisering och JWT | 9/9 PASS. `alg=none`, påhittad hemlighet, utgången token, påhittad `service_role`, HEAD och Auth `/user` nekas |
| O1 OpenAPI-ytan | **EJ VERIFIERAT.** 401 "Invalid API key": API-beskrivningen visas inte med anon-nyckeln. Skyddet för de enskilda funktionerna täcks av D2–D18 |
| B1–B8 inbjudningsspärren | 18/18 PASS. B3.1–B3.11 gav var för sig 401 `42501` och aldrig "För många försök". B5 gav 406 `PGRST106` |
| C behörigheter | 12 PASS, **8 FAIL** (se 10.4) |
| D1–D18 felaktiga och skyddade anrop | 18/18 PASS. Samtliga skyddade funktioner 401 `42501`, D1 404 `PGRST202` |
| D19–D21 `agir-hub` GET | 3/3 PASS: `Fel hubbnyckel`, `Hubbnyckel saknas`, `Hubbnyckel saknas` |

### 10.4 Avvikelser och iakttagelser

**1. C-gruppen: 8 FAIL (kvarstår i historiken).**
Följande åtta tabeller svarade **401 `42501`** ("permission denied for function `is_member`/`is_owner`/`can_camera`"):
- `device_state`, `device_commands`, `member_presence`, `door_codes`
- `household_log`, `camera_events`, `device_history`, `household_abonnemang`

Testet förväntade tom lista (0 rader). Orsaken är att tabellernas RLS-policyer anropar hjälpfunktioner som anon saknar EXECUTE på. Ingen data lämnades ut; nekan sker tidigare än testet antog.

Resultaten står kvar som FAIL för den här körningen. **Framtida testkriterium för dessa tabeller: godkänt vid antingen tom lista eller `42501`.**

**2. O1: EJ VERIFIERAT** (se 10.3).

**3. B3 verifierar inte rate limiting.**
De 11 anropen nekades redan av EXECUTE-spärren (`42501`) innan funktionen kördes. Testet visar att anon inte kan anropa `join_household`. Det visar inte att gränsen för antal inbjudningsförsök fungerar.

**Gränsen för antal inbjudningsförsök är därmed ej verifierad via API.** Den är verifierad bara på databasnivå (BF 12/12).

**4. Iakttagelse, `kamera_aktiv`:** anon kan anropa funktionen (känt), och den svarar `true` för ett påhittat hushålls-id. Svaret avslöjar därför inte om ett hushåll finns. Detta är en iakttagelse som behöver bedömas separat (är `true` rätt standardvärde för okända hushåll?), inte ett bekräftat säkerhetsfel.

### 10.5 UI-resultat (stagingappen, utan session)
- Sidan svarade 200. Omdirigeringskedjan stannade på `agir-home-r1-staging.vercel.app`, och slutadressen var `/valkommen`.
- Utan session gjordes inga anrop till Supabase: inga RPC-anrop, ingen `join_household` och inga skrivförsök (0 blockerade).
- Paketet innehåller staging-ref:en och inte produktions-ref:en.

### 10.6 Efterkontroll
Samtliga 37 jämförelser var identiska med förkontrollen, utom tidsstämpeln:
- **Verksamhetsdata** (antal och innehållsfingeravtryck): hushåll (2), medlemmar (6), `join_attempts` (11, max id 113), `security_events` (601, max id 734), `device_commands` (831, max id 923), `device_state`, `household_state`, `devices`, `household_hub_tokens`.
- **Sekvenser:** `join_attempts_id_seq` 163, `security_events_id_seq` 795, `device_commands_id_seq` 970, `household_log_id_seq` 33, `device_history_id_seq` 115. `leads`, `camera_events` och `alerts` har inget värde.
- **Funktioner och triggrar:** `fn_fp`, `join_household` (md5 och ACL), `trig_fp`, spärren `agir_r1_block_join`.
- **Rättigheter och RLS:** `acl_fp`, RLS-flaggor, `pol_fp`, rättighetsmatris för anon/authenticated, `exec_anon`, `exec_authenticated`, funktioner med NULL ACL.
- **Autentiseringsdata** (antal och fingeravtryck): `auth.users` (6), `auth.identities` (6), `auth.sessions` (229), `auth.refresh_tokens` (229, max id 229), `auth.audit_log_entries` (0), `auth.one_time_tokens` (0).

S2 lämnade alltså inga spår i databasen, inte heller i sekvenserna eller i autentiseringsdatan.

### 10.7 Ej testat (uppskjutet till separata, kontrollerade tester)
1. **Tabellskrivningar via API** (INSERT, UPDATE, DELETE, UPSERT). Nekan är bara verifierad via katalogen (`has_table_privilege` och policyer), inte via API.
2. **Skrivande RPC via POST**, i en läs/skriv-transaktion. GET visade EXECUTE-nekan (42501) men inte beteendet vid POST.
3. **Pushfunktionen** `agir-push` (sidoeffekt: utskick).
4. **Hubbens POST-del** i `agir-hub`.
5. **API-baserad rate limiting** för inbjudningar (beslut D3 = R-a). Väntar på att inbjudningar öppnas igen.
