# Agir Home R1 – alternativ B: verifiering (B8) och exakta spärrar

Datum: 2026-12-08, 08:59–09:06 UTC. Gren: `claude/agir-home-produktanalys` (analysgrenen).

**Status:** Detta är en verifiering. Ingen produktionsåtgärd har gjorts och inga migreringar har körts mot produktion. Ingen kod har ändrats och inget har pushats eller mergats. Vercel, Supabase och hubben är orörda. R1 är fortfarande låst på `907816b`, och R1-grenen `claude/exciting-hamilton-onhtmp` står kvar på `611045e`.

**Hur verifieringen gjordes:**
- **Produktion** (ref `owbfmtzlcbezfhpheyje`, kontrollerad `ACTIVE_HEALTHY` före varje anrop): bara läsfrågor, och resultaten anges som antal utan personuppgifter.
- **Spärrarna:** provade i en lokal engångsdatabas (PostgreSQL 16). Den byggdes från produktionens schema (`supabase/baseline/01_production_2026-12-07.sql`) och R1:s migreringar och rollbacks. Alla filerna är byte-identiska med `907816b`, kontrollerat med sha256.

---

## Sammanfattning

| # | Punkt | Resultat |
|---|---|---|
| 1 | Anslutna hubbar | **0 hubbar.** Ingen hubb har anslutit sedan 2026-12-07. Senaste hubbkontakt var 2026-12-04 14:09:32 UTC. `agir-hub` har inte anropats en enda gång sedan 2026-12-06 09:00. |
| 2 | Medlemsroller | Ett hushåll har två medlemmar: en `agare` och en `vuxen`. **Båda har alla sex behörigheter**, inklusive `las` och `larm`, och ingen utgångstid. Det kräver ditt beslut, se 2.3. |
| 3 | Hubbnycklar ogiltiga | Exakt SQL finns i 3.1. Både `agir-hub` och `agir-push` svarar 401 på okända nycklar. **Lokalt:** den gamla nyckeln hittar inget och ägaren kan inte läsa den nya. |
| 4 | Inbjudningar spärrade | Exakt SQL finns i 4.1. Spärren tas i databasen. **Lokalt:** ett anrop ger `ERROR 42501` och ingen ny medlemsrad skapas. |
| 5 | Spärren efter M2 och vid rollback | **Spärren består inte av sig själv.** M2 och rollbacken av M2 ger tillbaka rätten, vilket de negativa kontrollerna visar. Med omspärrning efter varje sådant steg håller den i alla 8 lägen. Totalt 49 PASS och 6 förväntade FAIL. |
| 6 | Återaktivering efter S2 | Ordning, SQL och kontroller finns i avsnitt 6. |
| 7 | Runbook | Nytt avsnitt 4.5 i analysgrenens kopia av `AGIR_HOME_R1_PRODUCTION_PREFLIGHT.md`. R1-grenens kopia och `907816b` är oförändrade. |

---

## 1. Anslutna hubbar

Mätt i produktion 2026-12-08 08:59 UTC. Loggarna kontrollerades igen 09:06 UTC.

| Kontroll | Värde |
|---|---|
| Hushåll / hubbnycklar | 24 / 24 |
| Hushåll med `runner = hub` nu | 0 |
| `hubSeen`-poster | 7 nycklar, alla med värdet 0 (1970) |
| `hubSeen` sedan 2026-12-07 | 0 |
| Senaste hubblogg (`household_log`, `source = 'hub'`) | 2026-12-04 14:09:31 UTC |
| Hubbloggrader sedan 2026-12-07 | 0 |
| Senaste hubbrapport av enhetsläge | 2026-12-04 14:09:32 UTC |
| Rapporter sedan 2026-12-07 | 0 |
| Kommandon skapade eller utförda sedan 2026-12-07 | 0 |
| Edge-loggar 2026-12-06 09:00 → 2026-12-08 09:00 | **0 funktionsanrop.** De enda posterna är 2 `GET /auth/v1/settings` från 2026-12-07 16:04. |
| Edge-loggar senaste 24 h (kontroll 09:06) | Samma: 0 funktionsanrop |

**Varför loggarna är ett säkert bevis:** en hubb som kör anropar `agir-hub` hela tiden:
- var 2:e sekund för kommandon (`hub/main.ts:533`);
- var 30:e sekund i `tick` (rad 529, som anropar `hamta()` på rad 415);
- var 5:e minut för heartbeat (rad 535).

Inga anrop alls på över 48 timmar betyder alltså att ingen hubb körs, oavsett version eller installationssätt. **Slutsats:** ingen hubb har anslutit sedan 2026-12-07.

## 2. Medlemsroller i hushållet med två medlemmar

### 2.1 Resultat (produktion, 08:59 UTC, bekräftat 09:06 UTC)

| | Medlem 1 | Medlem 2 |
|---|---|---|
| Roll | `agare` | `vuxen` |
| `ljus`, `varme`, `las`, `larm`, `kamera`, `ladd` | alla `true` | alla `true` |
| `expires_at` | ingen | ingen |
| Gick med | 2026-12-04 | 2026-12-04 |

Övriga uppgifter:
- Medlemsrader totalt: 2. Senaste anslutning: 2026-12-04 13:57 UTC.
- Anslutningar sedan 2026-12-07: 0.
- Hushåll utan medlemmar: 23, alla skapade senast 2026-12-04 13:57.

### 2.2 Vem kan lägga till medlemmar (produktion, kontrollerat 09:06)

| Kontroll | Resultat |
|---|---|
| Funktioner som skriver till `household_members` | Bara `create_household(text,text)` och `join_household(text,text)` |
| `create_household` | Lägger bara in **anroparen själv** som `agare` i ett **nytt** hushåll. Ingen kan läggas till i ett befintligt hushåll den vägen. |
| Policyer för INSERT på `household_members` | **Inga.** Med RLS kan klienter inte skriva rader direkt. |
| `join_household`, rätt att köra | `authenticated = true`, `anon = false` (i dag) |

`join_household` är alltså den enda vägen in i ett befintligt hushåll. Det gäller både appens kodfält och inbjudningslänken, som går via samma funktion (`src/cloud/index.ts:131`).

### 2.3 Beslut som krävs (BG3)

Medlem 2 är `vuxen` med `las` och `larm`. Det innebär följande:
- **Efter R1 (M2)** kan medlem 2 låsa upp och slå av larmet via servern, med appens bekräftelsedialog. Det är samma som i dag.
- **Under alternativ B finns ingen hubb.** Automationer som låser upp eller larmar av nekas alltid av servern (kanal `automation`). Hubbvägen till F1 är därmed stängd även för den här medlemmen.

Välj ett av två alternativ:
- **(a)** Behåll medlem 2 som `vuxen` med `las` och `larm`. Det betyder att hushållet medvetet behåller den nivån.
- **(b)** Ägaren begränsar medlem 2 i appen före R1 (Konto → Medlemmar). Det går via `set_member`, som bara ägaren får köra, så ingen produktionsåtgärd från oss behövs.

Vid (b) visar en läsfråga resultatet. Den finns i runbooken under steg AB-0.

---

## 3. Hubbnycklarna görs ogiltiga (BG1)

### 3.1 Exakt SQL

SQL:en körs som en enda transaktion med service role. sha256 är `e9fdf776…` för de lokalt provade raderna.

```sql
begin;
create temp table old_token_hash on commit drop as
  select household_id, md5(token) h from public.household_hub_tokens;
-- BG1: varje nyckel byts mot ett nytt slumpvärde som ingen känner till
update public.household_hub_tokens set token = encode(gen_random_bytes(24), 'hex');
-- och ingen klient kan längre läsa nycklar
revoke select on public.household_hub_tokens from anon, authenticated;
-- BG2 (avsnitt 4) i samma transaktion
revoke execute on function public.join_household(text, text) from public, anon, authenticated;
-- bevis i transaktionen: ingen gammal nyckel finns kvar, annars rullas allt tillbaka
do $$ begin
  if exists (select 1 from public.household_hub_tokens t join old_token_hash o using (household_id)
             where md5(t.token) = o.h) then raise exception 'old hub key still valid'; end if;
end $$;
commit;
```

Om kontrollen slår till rullas hela transaktionen tillbaka och ingenting ändras.

### 3.2 Hur servern nekar

**`agir-hub`** (produktion v7, `supabase/rollback/agir-hub.v7.index.ts:62-64`). R1:s v8 har samma rader (`supabase/functions/agir-hub/index.ts`, identisk med `907816b`).
```ts
const token = req.headers.get("x-agir-hub") ?? "";
if (!/^[0-9a-f]{16,}$/i.test(token)) return json({ error: "Hubbnyckel saknas" }, 401);
const { data: t } = await admin.from("household_hub_tokens").select("household_id").eq("token", token).maybeSingle();
if (!t) return json({ error: "Fel hubbnyckel" }, 401);
```
Varje åtgärd ligger efter kontrollen: `states`, `commands`, `ack`, `claim`, `heartbeat`, `log`, `vecka`, `code_status` och GET av inställningar.

**`agir-push`** (produktion v2, läst 09:05). Nyckeln gäller även här, och okända nycklar nekas på samma sätt:
```ts
const hub = req.headers.get("x-agir-hub");
if (hub) { const { data } = await admin.from("household_hub_tokens").select("household_id").eq("token", hub).maybeSingle();
           if (!data) return json({ error: "Fel hubbnyckel" }, 401); … }
```
`agir-turn` använder inte hubbnycklar.

**Hubben själv** (`hub/main.ts`, identisk med `907816b`):
- `cloud()` kastar ett fel vid alla svar som inte är 2xx (rad 72).
- `main()` börjar med `await hamta()` (rad 519). En hubb som **startar** utan giltig nyckel kastar fel, och `main().catch` avslutar processen (rad 539). Hubben hinner aldrig ansluta till Home Assistant och kör inga automationer. Det gäller alla versioner och alla installationssätt.
- **Kvarvarande risk:** en hubb som **redan kör** fångar felet i `tick` (rad 415) och fortsätter med sitt senast hämtade läge. Den risken är utesluten av avsnitt 1: ingen hubb kör. Runbooken kontrollerar det igen omedelbart före BG1 (AB-0).

**Varför ingen kan få fram en giltig nyckel (kontrollerat i produktion 09:06):**
- Ingen funktion lämnar ut nyckeln. Den enda funktion som rör tabellen är `create_household`, som bara skapar en rad.
- RLS har bara SELECT-policyn "ägaren ser hubbnyckeln". Utan SELECT-rättigheten finns ingen läsväg kvar.
- INSERT, UPDATE och DELETE från klienter saknar policy och nekas redan i dag. Ingen kan alltså skriva in en egen, känd nyckel.
- Nya hushåll får en slumpad nyckel via kolumnens standardvärde (`encode(gen_random_bytes(24),'hex')`), och den kan inte heller läsas.

**Klientens beteende** (`src/cloud/index.ts:242-243`): när ägarens läsning nekas sätts `hubToken` till `null`. Appen visar då ingen nyckel, och inget kraschar.

**Bieffekt:** veckosammanfattningens reservväg (`src/cloud/index.ts:192`) använder nyckeln och slutar fungera.

### 3.3 Verifiering lokalt

Resultaten för BG1 visas för alla steg 1–8 i 5.2:

| Kontroll | Resultat i alla 8 lägen |
|---|---|
| Ägaren läser sin nyckel | `ERROR 42501: permission denied for table household_hub_tokens` |
| Edge-uppslag (service role) med den gamla nyckeln | `NULL`, det vill säga 401 |
| Nytt hushåll skapat efter spärren: ägaren läser nyckeln | `ERROR 42501` |

Kontroll före spärren (steg 0): ägaren **kan** läsa nyckeln. PASS.

### 3.4 Verifiering i produktion (runbook AB-2, ej utfört)

Kontrollen sker i tre led:

1. **I transaktionen:** md5-jämförelsen i 3.1.
2. **SQL efteråt:**
   - `has_table_privilege('authenticated','public.household_hub_tokens','select')` och motsvarande för `anon` ska båda vara `false`.
   - `select count(*) from public.household_hub_tokens` ska vara oförändrat: 24, plus eventuella nya hushåll.
3. **HTTP** med ett slumpat nyckelvärde i rätt format (aldrig en riktig nyckel):

```bash
K=$(openssl rand -hex 24)
curl -s -o /dev/null -w '%{http_code}\n' -H "x-agir-hub: $K" https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1/agir-hub
curl -s -o /dev/null -w '%{http_code}\n' https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1/agir-hub
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H "x-agir-hub: $K" -H 'Content-Type: application/json' -d '{"title":"t"}' https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1/agir-push
```

Förväntat resultat:
- `401` med `Fel hubbnyckel`;
- `401` med `Hubbnyckel saknas`;
- `401` med `Fel hubbnyckel`.

Ett slumpvärde visar bara att okända nycklar nekas. Att **de tidigare** nycklarna är okända bevisas av md5-kontrollen i transaktionen, eftersom ingen hubb har dem i bruk (avsnitt 1).

---

## 4. Inbjudningsfunktionen spärras (BG2)

### 4.1 Exakt SQL

SQL:en ingår i transaktionen i 3.1. Den kan också köras för sig vid omspärrning; sha256 är `f9bcd4d1…`.

```sql
revoke execute on function public.join_household(text, text) from public, anon, authenticated;
```

### 4.2 Effekt

| | Efter spärren |
|---|---|
| Gå med via kod eller länk | Databasen nekar med `42501 permission denied for function join_household`. Ingen rad skapas. |
| Befintliga medlemmar | Påverkas inte. De läser och styr som förut. |
| Ägarens knapp "Ny kod" (`new_invite_code`) | Fungerar fortfarande. Den skapar bara en kod, som inte kan användas. |
| Felmeddelande i appen | Appen visar Postgres-texten oöversatt, eftersom `swe()` i `src/cloud/index.ts:93-101` inte känner igen den. Funktionellt rätt men inte snyggt. Ändras inte (ingen kodändring). |
| Service role | Har kvar rätten. Ingen klient använder service role. |

### 4.3 Kontroll

```sql
select has_function_privilege('authenticated','public.join_household(text,text)','execute') auth,
       has_function_privilege('anon','public.join_household(text,text)','execute') anon,
       has_function_privilege('public','public.join_household(text,text)','execute') pub;   -- förväntat: false, false, false
```

Löpande till S2 ska `select count(*), max(joined_at) from public.household_members` stå kvar på 2 och 2026-12-04 13:57, om inte ägaren själv skapar nya hushåll. `create_household` påverkas inte av spärren.

---

## 5. Består spärren efter migrering 2 och vid rollback?

### 5.1 Kodgranskning

| Fil (identisk med `907816b`) | Rad | Effekt på spärren |
|---|---|---|
| `migrations/20261208100000_r1_security_foundation.sql` (M1) | – | Rör varken `join_household` eller `household_hub_tokens`. Spärren består. |
| `migrations/20261208100100_r1_security_enforcement.sql` (M2) | 129 | `grant execute on function public.join_household(text, text) to authenticated;` **BG2 hävs.** |
| `rollback/20261208100100_r1_security_enforcement.down.sql` | 38 | Samma grant. **BG2 hävs.** |
| `rollback/20261208100000_r1_security_foundation.down.sql` | – | Rör inget av dem. Spärren består. |
| Alla fyra | – | Rör inte `household_hub_tokens`. **BG1 består alltid.** |

### 5.2 Körning lokalt

Två databaser användes:
- **`altb`:** 0 → spärr → M1 → M2 → omspärr → M2 ned → omspärr → M1 ned.
- **`altb2`:** spärr → M1 → M2 → omspärr → återaktivering.

Varje steg kontrollerar sex saker:
- att `authenticated` inte får köra `join_household`;
- att ett anrop ger 42501;
- att ingen ny medlemsrad skapas i steget;
- att ägaren inte kan läsa nyckeln;
- att den gamla nyckeln ger 401;
- att ett nytt hushålls nyckel inte kan läsas.

| Steg | Läge | Join nekad | Ingen ny medlem | Nyckel oläsbar | Gammal nyckel 401 | Nytt hushåll oläsbart |
|---|---|---|---|---|---|---|
| 0 | Före (kontroll: join tillåten, nyckel läsbar) | – | – | – | – | – (2/2 PASS) |
| 1 | Spärr före M1 | PASS | PASS | PASS | PASS | PASS |
| 2 | Efter M1 | PASS | PASS | PASS | PASS | PASS |
| 3 | Efter M2, **utan omspärr** | **FAIL** (`auth=true`, join lyckades) | **FAIL** | PASS | PASS | PASS |
| 4 | Efter M2 + omspärr | PASS | PASS | PASS | PASS | PASS |
| 5 | Efter M2-rollback, **utan omspärr** | **FAIL** (`auth=true`, join lyckades) | **FAIL** | PASS | PASS | PASS |
| 6 | Efter M2-rollback + omspärr | PASS | PASS | PASS | PASS | PASS |
| 7 | Efter M1-rollback | PASS | PASS | PASS | PASS | PASS |
| 8 | Hela R1 (M1+M2) + omspärr, ny databas | PASS | PASS | PASS | PASS | PASS |

**Totalt 49 PASS och 6 FAIL.** Alla sex FAIL ligger i steg 3 och 5 och är avsiktliga negativa kontroller. De bevisar att omspärrningen är nödvändig, och att kontrollfrågan i 4.3 faktiskt upptäcker en hävd spärr.

**Glapp:** mellan `apply_migration` för M2 och omspärrningen är join tillåten. I praktiken handlar det om sekunder, och det kräver en giltig inbjudningskod till ett av hushållen. Runbooken lägger omspärrningen som nästa åtgärd utan paus, i samma arbetspass. Om du vill stänga glappet helt kan alla inbjudningskoder slumpas om först. Det är en dataändring och därför ett eget beslut (P-B2 nedan). Den föreslås inte som standard.

---

## 6. Återaktivering efter S2

Båda spärrarna hävs **var för sig** och bara när motsvarande del av S2 är validerad i staging och driftsatt.

### 6.1 Inbjudningar (hävs efter S2 steg 1: M1–M3, M5)

1. Förutsättningar:
   - S2 steg 1 är driftsatt;
   - nya medlemmar blir `gast` med minsta behörighet;
   - rollen sätts bara av ägaren;
   - hastighetsgränsen för koder är aktiv.
2. **Slumpa om alla inbjudningskoder** innan rätten ges tillbaka, så att koder och länkar som delades före spärren inte börjar gälla igen. Det är en dataändring och godkänns i S2:s produktionsplan.
3. Ge tillbaka rätten, om S2:s egen migrering inte redan gör det:
   ```sql
   grant execute on function public.join_household(text, text) to authenticated;
   ```
4. Kontroller:
   - `has_function_privilege` ska vara `authenticated = true`, `anon = false` och `public = false`;
   - en testanslutning i staging, därefter med en testanvändare i produktion, ska ge rollen `gast`.

### 6.2 Hubb (hävs efter S2 steg 2: H1, H2, H4, H5)

1. Förutsättningar:
   - S2 steg 2 är driftsatt;
   - hubben hämtar bara servergodkända automationer;
   - säkerhetsåtgärder från hubben går via serverns behörighetskontroll;
   - hubbversionen är släppt på **sin egen** releasegren efter beslut B4, inte på R1-grenen.
2. Ge ägare läsrätt till sin nyckel igen. Två alternativ:
   - **Enklast:** `grant select on public.household_hub_tokens to authenticated;`. Policyn "ägaren ser hubbnyckeln" begränsar till ägaren, och `anon` förblir utan rätt.
   - **Säkrare (rekommenderas för S2):** en `security definer`-funktion som lämnar ut nyckeln till ägaren först efter stegvis autentisering (D1/A1). Tabellen förblir då oläsbar.
3. Nycklarna behöver inte bytas igen. De nuvarande har bara funnits i databasen. Vill du ha en ren start kan samma `update` som i 3.1 köras en gång till.
4. Ägaren läser den nya nyckeln i appen (Anslut) och lägger in den i hubbens konfiguration. Hubben startar och första `hamta()` lyckas.
5. Kontroller:
   - en riktig hubb ska få 200;
   - ett slumpvärde ska få 401;
   - övervakningsfrågorna i runbookens 2.5 ska visa start-händelsen med versionstagg.

### 6.3 Verifierat lokalt (steg 9, simulering av återföringen, inte av S2)

| Kontroll | Resultat |
|---|---|
| Ägaren läser den nya nyckeln (48 hex) | PASS |
| Den nya nyckeln skiljer sig från den före spärren | PASS |
| Edge-uppslag med den nya nyckeln hittar hushållet | PASS |
| Join fungerar igen | PASS |
| `anon` kan fortfarande inte läsa nycklar | PASS |

---

## 7. Runbook

Runbooken har fått avsnitt **4.5 "Alternative B"** i analysgrenens kopia av `docs/AGIR_HOME_R1_PRODUCTION_PREFLIGHT.md`. Där finns:
- tilläggsstegen AB-0 till AB-5;
- att steg 6 hoppas över;
- omspärrning efter steg 7 och efter varje rollback av M2;
- övervakning fram till S2.

Det här ändras **inte**:
- R1-grenens kopia av runbooken;
- R1:s migreringar, edge function och webbapp;
- `907816b`.

Stegen i 4.3 står kvar. 4.5 anger bara vad som läggs till eller hoppas över.

**Torrkörning av AB-0-frågorna** (läsning i produktion, 09:09 UTC): frågorna kördes oförändrade för att kontrollera att kolumnnamnen stämmer. De gav dagens utgångsläge före spärren:
- `runner_hub = 0`, `hub_log_rows = 0`;
- `members = 2`, `last_join = 2026-12-04 13:57:34 UTC`;
- `hub_keys = 24`;
- `join_auth = true`, `keys_auth_select = true`;
- P-B1-raden: `vuxen` med alla sex behörigheter `true` och ingen utgångstid;
- edge-loggarna: 0 anrop till `/agir-hub` under 24 h.

Efter AB-1 ska `join_auth` och `keys_auth_select` vara `false`.

---

## 8. Uppdaterad blockerarlista inför R1

> **Ersatt 2026-12-08:** gäller blockerarlistan och besluten nedan finns en nyare version i `AGIR_HOME_R1_ALTB_SAKER_SPARR.md` §5. Där finns också den atomära inbjudningsspärren BG2-G, som ersätter beslut P-B2.

| # | Blockerare | Status |
|---|---|---|
| **B1** | Produktionsgren för de tre Vercel-projekten (Settings → Git → Production Branch) | **Öppen.** Kräver svar från dig. |
| **B2** | Bekräftad Supabase-backup från i dag, eller PITR | **Öppen.** Kräver svar från dig. |
| **B3** | Vercel-ändringarna V1–V4 (och V5) godkända | **Öppen.** |
| **B4** | Hubbens releasegren | **Behövs inte för R1** med alternativ B (ingen hubbrelease). Avgörs före S2 steg 2. |
| **B5** | Val mellan A och B | **Preliminärt B.** Kvar: ditt godkännande av produktionsåtgärderna BG1 och BG2 (SQL i 3.1 och 4.1) och av runbookens avsnitt 4.5. |
| **B6** | Beslut om stagingbranchen efter R1 | **Öppen**, påverkar inte starten. |
| **B7** | Godkännande av körordningen: K1–K10 plus AB-0 till AB-5 och att steg 6 hoppas över | **Öppen.** |
| **B8** | Hubbar och medlemsroller | **Klar.** 0 hubbar, inga anslutningar sedan 2026-12-07. Medlemsrollerna är kontrollerade. Kvar: beslut P-B1. |

Beslut som tillkommer genom B8:

| # | Beslut | Alternativ |
|---|---|---|
| **P-B1** | Medlem 2 i hushållet med två medlemmar har `vuxen` med `las` och `larm` | (a) behåll, eller (b) ägaren begränsar i appen före R1 |
| **P-B2** | Glappet mellan M2 och omspärrning (sekunder) | (a) acceptera (rekommenderas: 0 anslutningar sedan 12-04), eller (b) slumpa om alla inbjudningskoder i AB-1 (en dataändring) |
| **P-B3** | Rått felmeddelande vid försök att gå med under spärren | (a) acceptera fram till S2, eller (b) översättning i S2 (kodändring, inte i R1) |
| *Info* | 23 hushåll utan medlemmar (skapade senast 12-04) | Påverkas inte av B. Kan städas efter R1; inget beslut krävs nu. |

## 9. Reproducera

Skripten ligger i sessionens arbetsyta, utanför repot:
- `fixture.sql` (`2e2003dd…`)
- `block.sql` (`e9fdf776…`)
- `reblock_join.sql` (`f9bcd4d1…`)
- `check.sql` (`8624b373…`)
- `reenable.sql` (`65913bbc…`)
- `run.sh`

**Testdatabasen** är PostgreSQL 16 och byggdes i den här ordningen:
1. `supabase/baseline/00_supabase_stubs.sql`
2. `supabase/baseline/01_production_2026-12-07.sql`
3. fixturen

Fixturen skapar tre testanvändare och ett hushåll via `create_household` som `authenticated`.

**Hur rollerna simuleras:** varje kontroll körs med `set local role` (`authenticated`, `anon` eller `service_role`), med `request.jwt.claims` satta som i Supabase.
