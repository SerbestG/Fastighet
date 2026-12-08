# Agir Home R1 – alternativ B: atomär inbjudningsspärr, hubbens anslutningsvägar och kvarvarande frågor

Datum 2026-12-08. Gren: `claude/agir-home-produktanalys`. Dokumentet bygger vidare på `AGIR_HOME_R1_ALTB_VERIFIERING.md`.

**Det här har inte gjorts:** ingen produktionsändring, ingen migrering, ingen kodändring, ingen merge och ingen push. Vercel, Supabase och hubben är orörda.

**Det här har gjorts:**
- Produktion (`owbfmtzlcbezfhpheyje`), staging (`tsamgmiwvdcvwpdetexo`) och Vercel har bara lästs.
- Alla spärrar har provats i en lokal engångsdatabas byggd från produktionsschemat plus R1-filerna, byte-identiska med `907816b`.

## Dina beslut 2026-12-08 (inarbetade)

| # | Beslut | Hur det upprätthålls |
|---|---|---|
| 1 | Ingen hubb installeras eller ansluter under R1. Steg 6 hoppas över. | BG1 (avsnitt 2). Installation går inte att förhindra tekniskt utan en ändring på R1-grenen; ett installerat tillägg avslutas vid start. |
| 2 | Nya medlemsinbjudningar är tekniskt spärrade | BG2 + **BG2-G** (avsnitt 1) |
| 3 | Den andra medlemmens behörigheter behålls | Ingen åtgärd. AB-0 kontrollerar att de är oförändrade. |
| 4 | Inget öppet fönster vid migrering 2 eller rollback | **BG2-G: spärr-trigger på `household_members`** (avsnitt 1). Inget glapp. |
| 5 | Felmeddelandet hanteras i S2 | Ingen åtgärd i R1. Med BG2-G får användaren i stället en svensk text i de lägen där triggern tar över. |

---

## 1. Inbjudningsspärren upprätthålls atomärt genom M2 och rollback

### 1.1 Varför `revoke` ensam inte räcker

Rätten att köra `join_household` är ett objekt som M2 själv skriver över:
- M2 rad 129 kör `grant execute … to authenticated`;
- rollbacken av M2 gör samma sak på rad 38.

Mellan `apply_migration` och nästa `revoke` finns då ett fönster. Det kan inte stängas utan att ändra R1:s migreringsfiler, och de är låsta.

### 1.2 Lösningen: spärren läggs på ett objekt som R1 inte rör

> **Ersatt av v2 (2026-12-08):** v1 nedan släppte igenom skaparen som ägare i ett *befintligt* hushåll utan medlemmar. Ingen klientväg kunde göra det, men `service_role` kunde. v2 kräver att hushållet har skapats i samma transaktion. Se `AGIR_HOME_R1_FORBEREDELSER.md` §2.

En `BEFORE INSERT`-trigger på `public.household_members` tillåter **bara** den rad som `create_household` skapar: skaparen själv som första medlem, med rollen `agare`. Alla andra rader nekas, oavsett vem som anropar och vilka funktionsrättigheter som gäller.

```sql
-- BG2-G (sha256 05c0683e… för den lokalt provade filen)
create or replace function public.agir_r1_block_join() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'agare'
     and exists (select 1 from public.households h where h.id = new.household_id and h.created_by = new.user_id)
     and not exists (select 1 from public.household_members m where m.household_id = new.household_id)
  then return new; end if;
  raise exception using errcode = '42501', message = 'Inbjudningar är tillfälligt avstängda.';
end $$;
revoke all on function public.agir_r1_block_join() from public, anon, authenticated;
drop trigger if exists agir_r1_block_join on public.household_members;
create trigger agir_r1_block_join before insert on public.household_members
  for each row execute function public.agir_r1_block_join();
```

**Varför den är atomär:** triggern gäller i samma transaktion som varje enskild `insert`. Den finns kvar från AB-1 tills den uttryckligen tas bort i S2. Ingen av R1:s fyra filer rör den:

| Fil (identisk med `907816b`) | Vad den gör med `household_members` | Påverkar BG2-G? |
|---|---|---|
| M1 `…foundation.sql` | Skapar `agir_audit_members` (AFTER-trigger, annat namn) | Nej |
| M2 `…enforcement.sql` | Ersätter `join_household` och ger tillbaka rätten att köra den | Nej. Den nya funktionen gör också en `insert`, som triggern nekar. |
| M2 ned | Återställer gamla `join_household` och ger tillbaka rätten | Nej |
| M1 ned | `drop trigger if exists agir_audit_members` (bara det namnet) | Nej |

I produktion (läst 09:2x) finns i dag **inga** triggers på `household_members` och inga hushåll med `created_by = null`. Kolumnen är `not null`, så namnet är ledigt och villkoret håller för alla befintliga hushåll.

`revoke` på `join_household` (BG2) behålls som **ett extra skikt**: med den får användaren ett fel redan innan funktionen körs. Omspärrningen efter M2 och efter rollback (AB-3/AB-4) behålls också. Säkerhetsgränsen är dock triggern, så om omspärrningen dröjer eller glöms finns ändå inget fönster.

### 1.3 Lokal verifiering: 132 PASS, 0 FAIL

Tre databaser kördes. Ingen av dem spärrades om någon gång, så varje läge testar det värsta fallet.

| Databas | Innehåll | Lägen som provades |
|---|---|---|
| C | Förslaget: BG1 + `revoke` + BG2-G | Spärrad → M1 → M2 → M2 ned → M2 igen → M2 ned + M1 ned |
| D | **Bara BG2-G**, ingen `revoke` alls (bevisar att triggern ensam täcker varje fönster) | Samma sex lägen |
| E | Hela R1 + BG2-G, därefter återaktivering | R1 körd → spärrar borttagna |

Varje läge kontrollerade tio saker:
1. att triggern finns och är aktiv;
2. att join från en inloggad användare nekas;
3. att ingen ny medlemsrad skapas;
4. att en direkt `insert` även som `service_role` nekas;
5. att ägaren inte kan läsa hubbnyckeln;
6. att den gamla nyckeln ger 401;
7. att `create_household` fortfarande fungerar (positiv kontroll);
8. att det nya hushållets nyckel inte går att läsa;
9. att befintlig ägare läser sitt hushåll som förut (positiv kontroll);
10. rättighetens läge, loggat som information.

Det avgörande resultatet är att join nekas **även när rättigheten är återgiven** (`auth=true`):

| Läge | Rätt att köra join | Svar på join-anrop |
|---|---|---|
| C-1 spärrad | `false` | `42501 permission denied for function join_household` |
| C-3 / D-3 efter M2 | **`true`** | `42501 Inbjudningar är tillfälligt avstängda.` |
| C-4 / D-4 efter M2 ned | **`true`** | `42501 Inbjudningar är tillfälligt avstängda.` |
| C-5 / D-5 M2 igen | **`true`** | `42501 Inbjudningar är tillfälligt avstängda.` |
| E-8 hela R1 | **`true`** | `42501 Inbjudningar är tillfälligt avstängda.` |
| E-9 återaktiverad (trigger borttagen + grant) | `true` | Join fungerar, och nyckeln går att läsa |

Fler observationer:
- Alla migreringar och rollbacks gick igenom felfritt med triggern på plats. Skriptet avbryts vid första fel, och kördes till slut.
- **Bieffekt:** en befintlig medlem som anger sin egen kod igen får också "Inbjudningar är tillfälligt avstängda." i stället för ingenting. Ingen rad ändras, och appen anropar inte join för befintliga medlemmar.
- Triggern påverkar inte uppdateringar och borttagningar. `set_member`, att lämna hushållet och ändring av visningsnamn fungerar som förut.

### 1.4 Om triggern inte skulle accepteras: alternativ

Om du av något skäl inte vill ha en trigger i produktion finns ett alternativ: M2 körs **som text** i en enda transaktion tillsammans med `revoke`, via `execute_sql`. Filen är oförändrad och byte-identisk, och raden i `supabase_migrations.schema_migrations` skrivs i samma transaktion.

Det är atomärt, men det frångår den validerade körmetoden (`apply_migration`) och måste upprepas för rollbacken. Jag rekommenderar triggern.

En event trigger på `GRANT` kräver superuser och avfärdas därför.

---

## 2. Hubbspärren: alla anslutningsvägar

| # | Väg | Status under B | Bevis |
|---|---|---|---|
| 1 | `agir-hub` (v7 i dag, v8 med R1) | **Stängd.** Hubbnyckeln kontrolleras först i `Deno.serve`, före varje åtgärd; okänd eller saknad nyckel ger 401. | v7: `rollback/agir-hub.v7.index.ts:62-64`; v8 (identisk med `907816b`): rad 66–74, ingen annan inloggningsväg (ingen `Authorization`/`getUser`) |
| 2 | `agir-push` med `x-agir-hub` | **Stängd.** Okänd nyckel ger 401. Utan nyckeln krävs en vanlig inloggad medlem, alltså appens väg. | Produktionskällan v2, läst i dag |
| 3 | `agir-turn` | Ingen hubbkoppling (bara STUN/TURN, kräver JWT) | Produktionskällan v1 |
| 4 | Databasfunktioner för hubben (`hub_claim_commands`, `hub_ack_commands`, `hub_report_states`, `hub_presence`, `hub_set_runner`) | **Stängda för klienter.** Finns inte i produktion i dag. Med M1 får bara `service_role` köra dem, och den nyckeln finns bara i edge functions. | M1 rad 788–820; produktion: `hub_fns_present = none` |
| 5 | Läsa nyckeln (`household_hub_tokens`) | **Stängd** efter BG1 (`revoke select`). Ingen funktion lämnar ut den. | Produktion: bara `create_household` refererar tabellen |
| 6 | Skriva en egen känd nyckel | **Stängd.** RLS har bara SELECT-policyn, så INSERT, UPDATE och DELETE från klienter nekas. | `pg_policies` i produktion |
| 7 | Äldre hubbversioner | **Stängda.** Alla 11 versioner av hubben i historiken autentiserar mot Agir bara med `x-agir-hub`. `Authorization: Bearer` i koden är Home Assistant-token mot Home Assistant, inte mot Agir. | Skanning av alla commits för `hub/main.ts` och `agir-hub.mjs` |
| 8 | Supabase direkt (REST eller Realtime) | Hubben har ingen Supabase-klient eller nyckel; den enda konfigurationen är `hub_token`. `anon` kan köra en enda funktion, `kamera_aktiv`, som returnerar en boolesk flagga. | `hub/main.ts:20-38`; produktion: `anon_exec_fns = kamera_aktiv` |
| 9 | Tillägget från R1-grenen (`#claude/exciting-hamilton-onhtmp`) | **Kan installeras men inte ansluta.** Paketet är identiskt med `907816b` (sha256 `5f68b00a…`, version 1.0.0) och pekar på produktion. Utan giltig nyckel avslutas det vid första `hamta()`. | `config.yaml`/`Dockerfile` vid `611045e`; `hub/main.ts:519, 539` |
| 10 | Ett eget skript med en **medlems** inloggning | Inte en hubbanslutning. Det kan bara det medlemmens app redan kan: `claim_device_command`, `complete_device_command` och `report_device_state` går via `agir_authorize`. Upplåsning och avlarmning från automationer nekas alltid (kanal `automation`); upplåsning från en person kräver bekräftelse. | M1 rad 805–813; R1:s säkerhetstester |
| 11 | Hubb mot **staging** | Påverkar inte produktion: annan databas och andra nycklar | – |
| 12 | Home Assistant direkt med HA-token (L8/BG4) | Utanför Agir och utanför servern. Den som har ägarens HA-token kan alltid styra HA. Organisatoriskt (BG4), och detsamma gäller efter S2. | Säkerhetsplanen L5/L8 |

**Slutsats:** Agir-hubben kan inte ansluta till produktion på någon väg. Den enda identitet en hubb har gentemot Agir är hubbnyckeln, och efter BG1 finns ingen giltig nyckel som någon klient kan läsa eller skriva.

Två saker ligger utanför vad servern kan hindra:
- **Väg 9:** installationen av tillägget. Den kräver en ändring på R1-grenen, som är fryst.
- **Väg 12:** direkt styrning av Home Assistant med HA-token.

Ingen av dem ger en Agir-anslutning.

**Beslut P-B4:** vill du även att tillägget inte ska gå att installera? Det kräver en ändring av `repository.yaml` eller `README.md` på en gren som Home Assistant läser. I dag är det R1-grenen, som är fryst. Utan ändringen gäller "kan installeras, startar inte".

---

## 3. R1 deployas från exakt `907816b`

| Kontroll | Resultat |
|---|---|
| Full sha | `907816b682248181f7c515e5d4daffb2241ab970` |
| Finns på fjärren | Ja, förfader till `origin/claude/exciting-hamilton-onhtmp` och `origin/claude/agir-home-produktanalys` |
| R1-filerna i `907816b` | Migreringar, rollbacks, edge function och hubbpaket kontrollerade med sha256 (se inledningen till `AGIR_HOME_R1_ALTB_VERIFIERING.md` och runbook 4.3) |
| R1-grenens head i dag | `611045e`, **11 commits efter** `907816b` |
| Vad de 11 commits ändrar | Atmosfär 1–7, Agir Home 3 och dokument. 44 filer i webbappen; **inga ändringar** i `supabase/`, `hub/` eller `agir-hub-addon/`. |
| Atmosfär-filer i `907816b` | 0 (`atmosfar.ts`, `hotspots.ts` saknas); vid `611045e`: 4 |
| Produktion i Vercel i dag | `dpl_5xN8…` (fastighet-agir-home) och `dpl_3Bomg…` (fastighet-agir-homes) från `7aa14ba`; `dpl_DYMQ…` (xpm4) från `1dc54d9`. Alla äldre än R1. |
| Har någon push skapat en produktionsdeploy? | **Nej.** Alla 40 deployer sedan 2026-12-07, även för `907816b`, `611045e` och analysgrenens commits, är förhandsversioner som har stoppats med `ERROR` av fail-closed-skyddet. |

**Risk:** steg 4 i runbooken anger gren **och** sha. Om sha utelämnas bygger Vercel grenens head (`611045e`), alltså med Atmosfär. Runbook 4.5 har därför fått ett krav:
- deployen görs med `gitSource.sha = 907816b682248181f7c515e5d4daffb2241ab970`;
- efteråt kontrolleras att `meta.githubCommitSha` är exakt den;
- annars avbryts deployen och den återställs.

Valfri förstärkning, P-B5: en git-tagg `r1-907816b` pekar ut releasen oföränderligt. Det kräver en push och kräver ditt godkännande.

---

## 4. Vercel, backup och staging: kvarvarande frågor

### 4.1 Vercel

| Fråga | Läge |
|---|---|
| **B1** Produktionsgren per projekt | Kan inte läsas här. **Indicier:** pushar till `claude/exciting-hamilton-onhtmp` och `claude/agir-home-produktanalys` har bara gett förhandsversioner, så ingen av dem är produktionsgren med automatisk deploy. Exakt värde krävs fortfarande (Settings → Git → Production Branch). |
| **B3** V1–V5 | Ej godkända. Oförändrade sedan runbook 4.2. |
| Förhandsversioner | Varje push till analysgrenen bygger i alla tre projekten och stoppas (ERROR). Ingen risk, men det ger brus. V3 (Ignored Build Step i två projekt) minskar det. |
| Deploy av exakt sha | Se avsnitt 3. Lagt till i runbook 4.5 (AB-D). |

### 4.2 Backup

| Fråga | Läge |
|---|---|
| **B2** Backup från i dag eller PITR | Kan inte läsas här (inget backup-API). Kräver svar från dig. |
| **Ny regel** | En återställning till en backup från **före** AB-1 tar bort BG1, BG2 och BG2-G **och** återställer de gamla hubbnycklarna. Efter varje återställning ska AB-1 köras igen och AB-2 verifieras, **innan** appen används. Det står nu i runbook 4.5. |

### 4.3 Staging (`r1-staging`, `tsamgmiwvdcvwpdetexo`)

| Fråga | Läge (läst i dag) |
|---|---|
| Status | `ACTIVE_HEALTHY`, `FUNCTIONS_DEPLOYED`, inte beständig |
| Databas | 27 migreringar; M1 och M2 körda igen efter rollbacktestet (`r1_security_enforcement_reapply` 2026-12-07 18:46). Guard-trigger på plats. `join_household` körbar. 2 testhushåll. |
| **Ny rekommendation (S-1)** | Generalrepetera AB-1 (BG1 + BG2 + BG2-G), AB-2, M2 ned, M2 igen och AB-3/AB-4 på staging före produktion, med appens join-flöde och ett riktigt HTTP-anrop mot stagingens `agir-hub`. Det är en stagingändring och kräver ditt godkännande. |
| **B6** | Beslut om stagingbranchen efter R1 (behåll till S2 för generalrepetitioner, eller ta bort). Jag rekommenderar att behålla den till S2. |

---

## 5. Uppdaterad blockerarlista

| # | Blockerare | Status |
|---|---|---|
| **B1** | Produktionsgren i de tre Vercel-projekten | **Öppen.** Indicier i 4.1; exakt värde krävs. |
| **B2** | Backup från i dag eller PITR | **Öppen** |
| **B3** | Godkännande av Vercel V1–V5 | **Öppen** |
| B4 | Hubbens releasegren | Inte för R1 (beslut 1). Avgörs före S2 steg 2. |
| **B5** | Alternativ | **B valt.** Kvar: slutligt godkännande av produktionsåtgärderna AB-1 (BG1 + BG2 + **BG2-G**) och runbook 4.5. |
| **B6** | Stagingbranchen efter R1 | **Öppen** (rekommendation: behåll till S2) |
| **B7** | Godkännande av körordningen: K1–K10, AB-0 till AB-5, AB-D, utan steg 6 | **Öppen** |
| B8 | Hubbar och medlemsroller | **Klar** |
| **B9** (ny) | Generalrepetition S-1 på staging | **Öppen.** Kräver godkännande; rekommenderas före produktion. |

| Beslut | Status |
|---|---|
| P-B1 andra medlemmen | **Avgjort:** behålls oförändrad |
| P-B2 fönster vid M2 | **Avgjort:** ersatt av BG2-G (inget fönster) |
| P-B3 felmeddelande | **Avgjort:** S2 |
| **P-B4** | Ska tillägget inte heller gå att *installera*? (Kräver ändring på en gren som Home Assistant läser.) **Öppet.** |
| **P-B5** | Git-tagg `r1-907816b` (push) — valfritt. **Öppet.** |

## 6. Reproducera

Skripten ligger i sessionens arbetsyta:
- `guard.sql` (`05c0683e…`);
- `check2.sql` (`13a7f3db…`);
- `run2.sh` (`4e8607e6…`);
- samt `fixture.sql` och `block.sql` från den tidigare verifieringen.

Databasen var en lokal PostgreSQL 16 med produktionsschemat från `supabase/baseline/`.
