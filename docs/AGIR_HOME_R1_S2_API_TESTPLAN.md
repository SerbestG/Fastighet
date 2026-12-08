# Agir Home R1 – testplan S2: API- och appflödestest på staging

Datum: 2026-12-08. **Status: plan för granskning. Inget är kört.** Testkörningen kräver ditt godkännande, och beslut D1–D4 (avsnitt 9) måste vara fattade först.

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
