# Agir Home R1 – förberedelser: tagg, BG2-G-granskning, generalrepetition S-1 och blockerare

Datum: 2026-12-08. Gren: `claude/agir-home-produktanalys`.

**Status:** S-1 (generalrepetitionen på staging) och S14 är utförda och granskade, se avsnitt 3.4–3.6. B9 är stängd med en reservation, som har minskats efter BF-testet på staging (12/12). Inget annat har utförts.
- Ingen tagg har skapats.
- Produktion och Vercel har bara lästs.
- Staging har bara ändrats inom S-1. S14 rullades tillbaka helt.
- Ingen deploy till produktion, ingen produktionsmigrering, ingen merge och ingen push har gjorts.

Produktionschecklistan finns i `AGIR_HOME_R1_PRODUKTIONSCHECKLISTA.md`.

## Beslut 2026-12-08 (inarbetade)

| Beslut | Innebörd |
|---|---|
| P-B4: **Nej** | Ingen ändring för att blockera installation av Home Assistant-tillägget. Nyckelspärren (BG1) gäller. |
| P-B5: **Ja, förbered** | Taggen `r1-907816b` är kontrollerad (avsnitt 1). Den skapas och pushas först efter ditt separata godkännande. |

---

## 1. Kontroll av taggen `r1-907816b` (inte skapad)

| Kontroll | Resultat |
|---|---|
| Objekttyp | `commit` |
| Full sha | `907816b682248181f7c515e5d4daffb2241ab970` |
| Ämne | "Fail closed on the Supabase target: no production fallback" |
| Datum | 2026-12-07T19:09:16Z |
| Förälder | `eeea84fd7ab04d17c17d4191109e8c627277255f` |
| Träd | `e4b79b92fc7c3fc5ef6ded167935968fda6c7e48` |
| Finns på fjärren | Ja, förfader till `origin/claude/exciting-hamilton-onhtmp` (head `611045e…`) |
| Taggen finns redan? | Nej, varken lokalt eller på fjärren. Fjärren har 0 taggar. |
| Innehåll | Ingen Atmosfär-kod. R1-filerna är kontrollerade med sha256 (`AGIR_HOME_R1_ALTB_VERIFIERING.md`). |

**Kommandon efter godkännande.** Taggen är annoterad, pekar på den **fulla** sha:n och ingen gren rörs:

```bash
git tag -a r1-907816b 907816b682248181f7c515e5d4daffb2241ab970 -m "Agir Home R1 release commit (alternative B). Deploy only this commit."
```

```bash
test "$(git rev-parse r1-907816b^{commit})" = "907816b682248181f7c515e5d4daffb2241ab970" && echo TAG-OK
```

```bash
git push origin refs/tags/r1-907816b
```

```bash
git ls-remote --tags origin r1-907816b
```

Den sista raden ska visa taggobjektet, och `r1-907816b^{}` ska peka på `907816b682248181f7c515e5d4daffb2241ab970`.

**Vad taggen gör:**
- Pushen skapar bara taggen. Den ändrar ingen gren.
- Vercel bygger normalt inte taggar.
- Taggen är en oföränderlig pekare. Deployen görs ändå med full sha (checklistan, steg P4).

---

## 2. Granskning av BG2-G

### 2.1 Fynd i granskningen och rättelse (v1 → v2)

**Svaghet i v1:** den släppte igenom skaparen som `agare` i **vilket som helst befintligt hushåll utan medlemmar**. Det finns 23 sådana hushåll i produktion.

- **Ingen klientväg kunde utnyttja det:** `create_household` skapar alltid ett nytt hushåll och `join_household` sätter rollen `vuxen`.
- **Men `service_role` kunde det.** Negativ kontroll: v1 svarade `inserted`.

**v2 kräver dessutom** att hushållet har skapats i **samma transaktion** (`h.created_at = now()`).
- `now()` är transaktionens starttid.
- Kolumnens standardvärde är `now()` (kontrollerat i produktion).

### 2.2 Exakt SQL (v2, som del av AB-1)

Hela AB-1 är en transaktion: BG1, BG2, BG2-G och kontroller (sha256 `6cc16e28…`, provad lokalt):

```sql
begin;
-- BG1: hubbnycklarna byts mot okända slumpvärden; ingen klient kan läsa nycklar
create temp table old_token_hash on commit drop as
  select household_id, md5(token) h from public.household_hub_tokens;
update public.household_hub_tokens set token = encode(gen_random_bytes(24), 'hex');
revoke select on public.household_hub_tokens from anon, authenticated;
-- BG2: yttre skikt, ingen får anropa join_household
revoke execute on function public.join_household(text, text) from public, anon, authenticated;
-- BG2-G: spärr på medlemsrader, oberoende av funktionsrättigheter
create or replace function public.agir_r1_block_join() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'agare'
     and exists (select 1 from public.households h
                  where h.id = new.household_id
                    and h.created_by = new.user_id
                    and h.created_at = now())
     and not exists (select 1 from public.household_members m where m.household_id = new.household_id)
  then
    return new;
  end if;
  raise exception using errcode = '42501', message = 'Inbjudningar är tillfälligt avstängda.';
end $$;
revoke all on function public.agir_r1_block_join() from public, anon, authenticated, service_role;
drop trigger if exists agir_r1_block_join on public.household_members;
create trigger agir_r1_block_join before insert on public.household_members
  for each row execute function public.agir_r1_block_join();
comment on function public.agir_r1_block_join() is 'R1 alternative B: no member can be added except the creator of a new household. Remove in S2 step 1.';
-- bevis i transaktionen; ett fel rullar tillbaka allt
do $$ begin
  if exists (select 1 from public.household_hub_tokens t join old_token_hash o using (household_id) where md5(t.token) = o.h)
    then raise exception 'AB-1: old hub key still valid'; end if;
  if has_table_privilege('authenticated','public.household_hub_tokens','select') or has_table_privilege('anon','public.household_hub_tokens','select')
    then raise exception 'AB-1: hub keys still readable'; end if;
  if has_function_privilege('authenticated','public.join_household(text,text)','execute') or has_function_privilege('anon','public.join_household(text,text)','execute')
    then raise exception 'AB-1: join_household still executable'; end if;
  if not exists (select 1 from pg_trigger where tgname = 'agir_r1_block_join' and tgrelid = 'public.household_members'::regclass and tgenabled = 'O')
    then raise exception 'AB-1: guard trigger missing'; end if;
end $$;
commit;
```

### 2.3 Säkerhetsmodell

| Del | Val | Skäl |
|---|---|---|
| Typ | `BEFORE INSERT … FOR EACH ROW` | Körs i samma transaktion som varje rad, före RLS-kontrollen och före konfliktkontrollen. Ett avslag rullar tillbaka hela anropet, inklusive `join_attempts`-raden i M2:s join. |
| Det enda som tillåts | Rollen `agare` + skaparen (`created_by`) + hushållet skapat i samma transaktion + inga medlemmar ännu | Det är exakt den rad `create_household` skapar. |
| Allt annat | `42501 Inbjudningar är tillfälligt avstängda.` | Gäller alla roller, även `service_role` och `postgres`. |
| `security definer`, ägare `postgres` | `postgres` har `bypassrls = true` och är inte superuser (läst i produktion) | Kontrollerna i triggern ser alla rader oavsett RLS. Med `security invoker` kunde RLS dölja befintliga medlemmar och få `not exists` att felaktigt bli sant. |
| `set search_path = ''` | Alla namn är schemakvalificerade | Skydd mot kapning av sökvägen |
| Rättigheter på funktionen | `revoke all … from public, anon, authenticated, service_role` | En triggerfunktion kan inte anropas direkt; borttagningen är extra hygien. Kontrollerat: `authenticated` och `anon` saknar EXECUTE. |
| Vem kan stänga av den | Bara tabellägaren (`postgres`) | `authenticated` får `must be owner of table household_members` (provat). `session_replication_role` kan inte sättas av `authenticated` eller `service_role` (läst i produktion), så triggern kan inte kopplas förbi. |
| Påverkan på UPDATE och DELETE | Ingen | Rollbyte går bara via `set_member` (bara ägaren). Medlemmar har UPDATE-rätt bara på kolumnen `display_name`, kontrollerat i produktion. |
| Förhållande till R1 | Inga namnkrockar | M1 skapar `agir_audit_members` (AFTER). M1 ned tar bara bort den, och M2 och M2 ned rör inga triggers på tabellen. |

### 2.4 Påverkan på att skapa egna hushåll

**Påverkas inte.** `create_household` gör i en transaktion: hushållet (`created_by = auth.uid()`, `created_at = now()`), sedan ägarraden, sedan state och nyckel. Ägarraden uppfyller alla villkor.

Verifierat lokalt i alla 13 lägen (C 1–6, D 1–6 och E-8): ägarraden skapas och nyckeln går inte att läsa.

Det enda som inte längre går, och som inte gick heller före spärren med klientroller:
- att lägga in en andra ägare i ett nytt hushåll;
- att någon annan än skaparen blir första medlem;
- att någon tar tillbaka ett gammalt hushåll utan medlemmar.

### 2.5 Risker och hantering

| Risk | Bedömning | Hantering |
|---|---|---|
| Befintlig medlem som anger sin egen kod igen får ett fel i stället för ingenting | Låg; ingen data ändras | Accepterat till S2 (samma beslut som för felmeddelandet) |
| Triggern finns i databasen men inte i repots migreringar (drift) | Medveten | Dokumenterad i runbook 4.5. Tas bort i S2 steg 1. Kommentaren på funktionen säger det. |
| Logisk återställning (`pg_dump`, enbart data) av medlemsrader nekas | Låg. Supabase backup och PITR är fysiska och påverkas inte. En full `pg_dump` skapar triggers efter datat. | Står i checklistan (återställningsregel). |
| Återställning till en punkt före AB-1 tar bort alla spärrar | Hög om den glöms | Regel: kör AB-1 och AB-2 igen innan appen används (checklistan R-regel) |
| Klockavvikelse i `created_at = now()` | Ingen. Båda värdena kommer från samma transaktion. | – |
| Prestanda | Försumbar: två uppslag på index (pk och unik) per ny medlemsrad, och det sker sällan | – |
| `TRUNCATE`- och `TRIGGER`-rättigheter för `authenticated` på `household_members` (Supabase standard) | Befintligt sedan tidigare. Går inte att nå via PostgREST. Att skapa en trigger kräver SQL-åtkomst; att stänga av en kräver ägarskap. | Informationspunkt till S2 (hygien), ingen R1-åtgärd |

### 2.6 Verifiering lokalt (PostgreSQL 16, produktionsschema + filerna i `907816b`)

- **v2 genom alla lägen:** 223 PASS och 0 FAIL (`run3.sh` `ca8fe37c…`, `check3.sql` `bc27ee44…`, `guard_v2.sql` `e26c2bc9…`). Lägena var C (förslaget) och D (bara triggern) genom M1, M2, M2 ned, M2 igen och M1 ned, utan omspärrning, samt E (hela R1 och sedan återaktivering).
- **Sex nya kontroller:**
  1. Ett befintligt hushåll utan medlemmar kan inte tas tillbaka.
  2. Bara en första medlem per nytt hushåll.
  3. Någon annan än skaparen kan inte bli första medlem.
  4. `authenticated` saknar EXECUTE på funktionen.
  5. `anon` saknar EXECUTE på funktionen.
  6. `authenticated` kan inte stänga av triggern, och visningsnamnet kan fortfarande ändras.
- **Negativ kontroll av v1:** kontroll 1 gav `inserted` (FAIL), vilket bekräftar fyndet i 2.1.
- **AB-1 som en enhet:** commit gick igenom; en andra körning gick också igenom (idempotent); därefter M1 och M2. 34 PASS och 0 FAIL.

---

## 3. Generalrepetition S-1 på staging (utförd 2026-12-08, B9 stängd med reservation)

### 3.1 Utgångsläge på staging (läst i dag)

| | Värde |
|---|---|
| Branch | `r1-staging`, ref `tsamgmiwvdcvwpdetexo`, `ACTIVE_HEALTHY`, inte beständig |
| Databas | 27 migreringar; M1 och M2 körda; 37 policyer; triggern `agir_audit_members`; `join_household` körbar; nycklar läsbara |
| Data | 6 testanvändare, 2 testhushåll, 6 medlemmar (`agare` ×2, `vuxen` ×2, `gast` ×2), 1 hubbnyckel |
| Edge functions | `agir-hub` v12 (ezbr `1722268e…` = R1:s v8), `agir-push` v2, `agir-turn` v1 |

### 3.2 Mål

Köra produktionens ordning på staging, med exakt den SQL och de verktyg som ska användas i produktion:
- AB-0 → AB-1 → AB-2 → M1 → M2 → **ett försök att gå med innan omspärrning** → AB-3 → M2 ned → AB-4 → M2 igen → AB-3.
- Kontroller efter varje steg.

### 3.3 Exakta åtgärder

Varje steg börjar med att kontrollera att ref:en är `tsamgmiwvdcvwpdetexo` (`get_project`). Stoppa vid avvikelse.

| # | Åtgärd (verktyg) | Ändrar staging? | Verifiering | Förväntat |
|---|---|---|---|---|
| S0 | Ögonblicksbild: antal migreringar, policyer, triggers, rättigheter, medlemmar per roll, nycklar (`execute_sql`, bara läsning) | Nej | – | Som 3.1 |
| S1 | Gå till produktionens utgångsläge: `rollback/…enforcement.down.sql`, sedan `rollback/…foundation.down.sql` (`execute_sql`, filerna oförändrade) | **Ja** | Inga R1-funktioner och ingen guard-trigger på `household_state`; antalet policyer har ökat med 4 jämfört med S0 (M2:s fyra skrivpolicyer är tillbaka) | Samma som produktion i dag |
| S2 | AB-0-frågorna (bara läsning) plus edge-loggarna för `agir-hub` i staging | Nej | – | Siffrorna registreras |
| S3 | **AB-1**: `ab1.sql` (sha256 `6cc16e28…`) som ett enda `execute_sql`-anrop | **Ja** | Transaktionen går igenom | Inget undantag |
| S4 | AB-2 SQL: alla rättigheter `false`, triggern finns, antalet nycklar oförändrat | Nej | – | Som checklistan P2.2 |
| S5 | AB-2 HTTP mot **staging**: `agir-hub` med slumpad nyckel och utan nyckel, `agir-push` med slumpad nyckel | Nej | Statuskod och text | 401 `Fel hubbnyckel`, 401 `Hubbnyckel saknas`, 401 `Fel hubbnyckel` |
| S6 | Join-test som `authenticated` (testanvändare i hushåll A med hushåll B:s kod) i `begin … rollback` | Nej (rullas tillbaka) | Svar | `42501 permission denied for function join_household` |
| S7 | Positiv kontroll: `create_household` som testanvändare i `begin … rollback` | Nej (rullas tillbaka) | Ägarraden skapas, nyckeln går inte att läsa | Som lokalt |
| S8 | **M1** med `apply_migration` (namn `r1_security_foundation_s1`, filinnehåll `c5f60ad2…`) | **Ja** | R1-funktionerna finns; S4, S6 och S7 igen | Allt som ovan |
| S9 | **M2** med `apply_migration` (`r1_security_enforcement_s1`, `afeff54e…`) | **Ja** | **Utan omspärrning:** rättigheten är `true`, S6 ger `42501 Inbjudningar är tillfälligt avstängda.` | **Det här är provet på fönstret** |
| S10 | AB-3: `revoke execute on function public.join_household(text, text) from public, anon, authenticated;` | **Ja** | S4, S6 | Rättigheten `false`, `42501 permission denied…` |
| S11 | M2 ned: `rollback/…enforcement.down.sql` (`ddbe614d…`) | **Ja** | Utan omspärrning: S6 | `42501 Inbjudningar är tillfälligt avstängda.` |
| S12 | AB-4 (samma `revoke`) | **Ja** | S4, S6 | Som S10 |
| S13 | M2 igen med `apply_migration` (`r1_security_enforcement_s1b`), sedan AB-3 | **Ja** | S4–S7 | Slutläge = produktionens målbild |
| S14 | Lås och larm med R1:s säkerhetstester på databasnivå (befintliga tester, som i stagingrapporten) | Nej | PASS/FAIL | Inga regressioner av R1:s lås- och larmskydd |
| S15 | Rapport: tider, svar och ögonblicksbild efter | Nej | – | – |

**Slutläge efter S-1:** staging speglar produktionens målbild, det vill säga R1 och spärrarna. Därmed kan övervakningen (AB-5) också provas på staging. Stagingens egen hubb fungerar inte längre (ny nyckel); den kör inte i dag.

**Återställning av staging** (om du vill gå tillbaka efter S-1, eller vid fel). Kör i en transaktion:

```sql
drop trigger if exists agir_r1_block_join on public.household_members;
drop function if exists public.agir_r1_block_join();
grant execute on function public.join_household(text, text) to authenticated;
grant select on public.household_hub_tokens to authenticated;
```

Kör sedan, vid behov, M1 och M2 igen till läget före S-1 (R1 körd). Hubbnyckeln förblir den nya.

**Vad S-1 inte gör:**
- rör inte produktion, Vercel eller hubben;
- deployar inga edge functions (`agir-hub` v12 är redan R1);
- ändrar inga testanvändares behörigheter.

### 3.4 Utfall S-1 (2026-12-08, 09:29–09:46 UTC)

Logg med alla tider och svar: S-1-loggen i arbetsytan. Sammanfattning nedan.

**Miljö.** Projektet kontrollerades före varje ändring. `get_project` svarar NotFound för en branch-ref, så kontrollen gjordes med `list_branches(owbfmtzlcbezfhpheyje)`: `r1-staging` = `tsamgmiwvdcvwpdetexo`, inte standardgren, `ACTIVE_HEALTHY`. Databasvärden var stagingens (`…c4a:9700…`) i varje frågesvar.

**Filer.** Allt kördes från `907816b`, kontrollerat med sha256: M1 `c5f60ad2…`, M2 `afeff54e…`, M1 ned `041eea4e…`, M2 ned `ddbe614d…`, AB-1 `6cc16e28…`. Det som `apply_migration` lagrade jämfördes med filerna (md5): M1 `29f179f7…` (54 988 tecken), M2 `77544483…` (8 730 tecken). Båda var identiska.

| Steg | Resultat |
|---|---|
| S0 | 27 migreringar, 37 policyer, `join_auth = true`, nycklar läsbara, 6 medlemmar |
| S1 | M2 ned och M1 ned: OK. 41 policyer (+4), inga R1-objekt, join = versionen före R1 |
| S2 | AB-0 registrerad: `runner_hub 1`, `hub_log_rows 33`, `members 6` |
| S3 | AB-1 som ett anrop: commit utan undantag |
| S4 | Alla rättigheter `false`, triggern finns, 1 nyckel. Nyckelns fingeravtryck bytt (`575e1fdd` → `980e702d`) |
| S5 | HTTP: 401 `Fel hubbnyckel`, 401 `Hubbnyckel saknas`, 401 `Fel hubbnyckel` |
| S6 | `42501 permission denied for function join_household`, 6 medlemmar |
| S7 | `create_household` fungerar. Nycklarna går inte att läsa (`42501`). Återställt |
| S8 | M1: OK. S4, S6 och S7 igen: som ovan |
| S9 | M2: OK. **Fönsterprovet utan omspärrning:** `join_auth = true`, men join stoppas med `42501 Inbjudningar är tillfälligt avstängda.` |
| S10 | AB-3: `permission denied` |
| S11 | M2 ned utan omspärrning: triggern stoppar fortfarande (`Inbjudningar är tillfälligt avstängda.`) |
| S12 | AB-4: `permission denied` |
| S13 | M2 igen, sedan AB-3: slutläget motsvarar produktionens målbild. S4–S7 godkända |
| S14 | Inte körd i S-1 (planfel, se nedan). Utförd separat som S14 (3.5) |
| S15 | 30 migreringar, 37 policyer, 6 triggers, 6 medlemmar, `last_join` oförändrad, 0 kvarlämnade join-försök eller säkerhetshändelser |

**Inbjudningsspärren höll i varje läge.** Det gäller M2 (`join_auth = true`), M2 ned och efter varje `revoke`. Antalet medlemmar var 6 hela tiden.

**Avvikelser i S-1:**
1. Projektkontrollen gjordes med `list_branches` i stället för `get_project` (se ovan). Resultatet är detsamma.
2. S9 avbröts av dig före M2 och återupptogs efter klartecken. Staging var stabil däremellan (kontrollerat 09:41).
3. S14 gick inte att köra oförändrad i S-1:s slutläge. Fixturen lägger in medlemmar direkt, och det stoppas av `agir_r1_block_join`. Planen hade inte förutsett det. S14 kördes därför separat, efter beslut.

### 3.5 S14: lås- och larmregression i en transaktion (2026-12-08)

**Utförande.** `security.sql` från `907816b` kördes i **en** transaktion på `tsamgmiwvdcvwpdetexo`:
1. `begin`
2. Triggern `agir_r1_block_join` stängdes av, bara inom transaktionen.
3. Testerna kördes.
4. Triggern sattes på igen.
5. Rapporten lämnades som undantag.
6. `rollback`.

Testlogiken var oförändrad. Bara psql-kommandona och slutrapporten byttes ut. Före körningen kontrollerades att sviten saknar `COMMIT`, externa anrop och separata anslutningar. Den kördes också först lokalt (samma utfall).

**Resultat: 128 godkända, 2 underkända, 130 totalt. Accepterat vid granskning.**

| Avsnitt | Resultat |
|---|---|
| 1 Gäst försöker låsa upp | 7/7 |
| 2 Gäst försöker larma av | 7/7 |
| 3 Automationer | 6/6 |
| 4 Enhetsläge | 10/10 |
| 5 Direkta API-anrop | 15/15 |
| 6 Utgånget medlemskap | 6/6 |
| 7 Hubbkommandon | 10/10 |
| 8 AI, väggpanel och röst | 10/10 |
| 9 Uppspelade kommandon | 11/11 |
| 10 Annat hushåll | 8/8 |
| 11 Vanlig användning | 23/25 |
| 12 Låsets tillstånd | 14/14 |

**Samtliga lås- och larmtester godkändes** (avsnitt 1, 2, 4, 7, 8, 9 och 12).

### 3.6 Dokumenterade avgränsningar och bieffekter (S-1 och S14)

| # | Avgränsning | Orsak | Konsekvens |
|---|---|---|---|
| A1 | **11.22** (fel kod ger inget svar och registreras) **underkänd**: `42501 permission denied for function join_household` | `join_household` är avsiktligt spärrad (BG2) | Förväntat. Inget fel i R1 |
| A2 | **11.24** (rätt kod fungerar) **underkänd**, samma fel | Som A1 | Förväntat. Inbjudningsflödet ska testas när spärren hävs (S2) |
| A3 | **11.23** (spärr efter 10 fel koder på 15 min) **godkändes utan att den faktiska försöksgränsen prövades** | Anropet nekades av rättighetsspärren, inte av försöksräknaren | **Brute-force-skyddet för inbjudningar är inte verifierat på staging.** Förslag: `AGIR_HOME_R1_BRUTEFORCE_TESTFORSLAG.md` |
| A4 | ID-sekvenserna gick vidare trots `rollback`: `device_commands_id_seq` 923 → 970 och `security_events_id_seq` 736 → 795 | Sekvenser i Postgres rullas aldrig tillbaka | **Förväntad bieffekt.** Bara luckor i framtida id:n. Inga rader finns kvar |
| A5 | `household_members` var låst medan S14-transaktionen pågick (några sekunder) | `alter table … disable trigger` | Ingen påverkan. Inga cron-jobb körs vid den tiden |
| A6 | Rapportundantaget från S14 finns i stagingens databaslogg | Rapporten lämnades som undantag | Bara information |

**Efterkontroll efter rollback (godkänd).** Kontrollen gjordes över en separat anslutning (pid 90061, 10:03:25 UTC) och jämfördes med läget före S14 (09:51:22). Följande var identiskt:
- Fingeravtryck: data (`ecb18e10…`), policyer (`320c1854…`), rättigheter (`4b8c687c…`), funktioner (`97dfd2a2…`) och triggers (`9fd8d992…`).
- Radantal per tabell och 6 användare i `auth.users`.
- `agir_r1_block_join` på (`O`). `join_auth` och `keys_auth` är `false`.
- Inget schema `t`, 0 testanvändare, 0 sessioner kvar i öppen transaktion och inga lås på `household_members`.
- 30 migreringar, 37 policyer och 5 cron-jobb.

---

## 4. Vad som krävs för att stänga blockerarna

| # | Vad som saknas | Vad du behöver göra eller lämna | Hur jag verifierar | Stängs när |
|---|---|---|---|---|
| **B1** Produktionsgren i Vercel | Vercels API svarar utan `link` och `productionBranch` (`get_project`, läst i dag). Jag gissar inte. | För vart och ett av `fastighet-agir-home`, `fastighet-agir-homes` och `fastighet-agir-home-xpm4`: **Settings → Git → Production Branch**. Skicka det exakta grennamnet, gärna en skärmbild. | Jag stämmer av mot deploy-historiken: ingen push till den grenen sedan 12-07 utan produktionsdeploy. Sedan föreslår jag V5 om grenen är R1-grenen eller analysgrenen. | Exakta namn finns och V5 är avgjord |
| **B2** Backup | Inget backup-API här | I Supabase: **Project → Database → Backups**. Uppge tid för senaste dagliga backup, om PITR är på (och fönstret), och plantyp. Om det inte finns någon backup från efter 2026-12-04 13:57 (sista dataändringen): ta en manuell logisk export (`pg_dump`) innan P1. | Jag jämför backuptiden med sista dataändringen. | Backup eller PITR bekräftad och nyare än 2026-12-04 13:57, eller export gjord |
| **B3** Vercel V1–V5 | Ditt godkännande | Godkänn V1–V4 (V4 tar bort gamla förhandsversioner och **går inte att ångra**; godkänn den separat eller skjut upp den). V5 avgörs av B1. | Efter utförandet: variabellistan har exakt 3 variabler, bara i Production; en ny förhandsversion stoppas (ERROR) | Godkänt och verifierat |
| **B6** Stagingbranchen | Ditt beslut | Välj: **(a)** behåll till S2 (rekommenderas: används för S-1, AB-5-repetition och S2), eller **(b)** ta bort efter R1. Gäller även Vercel-projektet `agir-home-r1-staging`, vars publika alias når bara stagingdata. | – | Beslut fattat |
| **B7** Körordning | Ditt godkännande | Godkänn `AGIR_HOME_R1_PRODUKTIONSCHECKLISTA.md` i sin helhet, efter S-1 (B9), med eventuella ändringar från S-1-rapporten. | – | Checklistan godkänd |
| B9 S-1 | – | **Genomförd 2026-12-08** (S-1 och S14, granskade) | Rapport 3.4–3.6 | Stängd **med reservation:** brute-force-skyddet är verifierat i databasen på staging (BF 12/12), men inte via appens API (S2) |

## 5. Blockerare just nu

| # | Status |
|---|---|
| B1 | **Öppen.** Kräver de exakta grennamnen från dig. |
| B2 | **Öppen.** Kräver backupuppgifter från dig. |
| B3 | **Öppen.** Kräver godkännande; V4 separat. |
| B5 | **Öppen.** Godkännande av AB-1 (nu med BG2-G v2, `6cc16e28…`). |
| B6 | **Öppen.** Beslut. |
| B7 | **Öppen.** Godkännande av checklistan. S-1 är nu klar, så den kan granskas. |
| B9 | **Genomförd, med reservation.** S-1 och S14 är godkända (128/130, avgränsningar A1–A6). Reservation: brute-force-skyddet för inbjudningar (11.23) var inte verifierat. Det är nu verifierat i databaslogiken på staging (BF 12/12, rollback, staging oförändrad, se `AGIR_HOME_R1_BRUTEFORCE_TESTFORSLAG.md` §7). Kvar: verifiering via appens API (S2). |
| P-B5 | Taggen är kontrollerad; skapande och push väntar på godkännande. |
| B4, B8, P-B1–P-B4 | Avgjorda eller inte relevanta för R1. |
