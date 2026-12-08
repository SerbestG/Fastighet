# Agir Home R1 – förslag: verifiera brute-force-skyddet för inbjudningar utan att öppna join

Datum: 2026-12-08. **Status:** utfört och godkänt både lokalt (12/12, avsnitt 6) och på staging `tsamgmiwvdcvwpdetexo` (12/12, avsnitt 7). Kvar att verifiera: samma skydd via appens API (S2, alternativ D).

Bakgrund: reservationen i B9, avgränsning A3 i `AGIR_HOME_R1_FORBEREDELSER.md` §3.6. I S14 godkändes test 11.23, men bara för att `join_household` är spärrad (BG2). Försöksräknaren prövades aldrig.

## 1. Vad som ska verifieras

`join_household` från M2 (`907816b`, filen `afeff54e…`) gör följande i tur och ordning:
1. Ingen inloggad användare (`auth.uid()` är null) → `Inte inloggad`.
2. Räknar **misslyckade** försök för kontot de senaste 15 minuterna. Är de **10 eller fler** → `För många försök. Vänta en stund och försök igen.`, innan koden ens slås upp.
3. Okänd kod → en rad med `ok = false` skrivs i `join_attempts`, och funktionen returnerar `null`.
4. Rätt kod → en rad med `ok = true` skrivs, sedan läggs medlemmen in. I R1 stoppas det av `agir_r1_block_join` (`Inbjudningar är tillfälligt avstängda.`).

Skyddet är steg 2. Det behöver verifieras på fem punkter:
- Gränsen slår till efter exakt 10 misslyckade försök.
- Den gäller även **rätt** kod.
- Den gäller per konto.
- Den gäller inom ett 15-minutersfönster.
- Bara misslyckade försök räknas.

## 2. Rekommenderat sätt: ägaranrop i en transaktion med rollback (alternativ A)

**Princip.** Funktionen anropas direkt som databasägaren (`postgres`), med `request.jwt.claims` satt till ett påhittat användar-id.
- Ägaren har redan `EXECUTE` (ACL `{postgres=X/postgres}`, kontrollerat i S-1).
- Funktionen är `security definer` med `search_path = ''`. Logiken är därför densamma oavsett vem som anropar.
- **Ingen rättighet ändras.** Ingen `grant`, och `authenticated`, `anon` och `public` saknar fortfarande `EXECUTE` under hela testet.
- **Triggern `agir_r1_block_join` stängs inte av.** Den behövs tvärtom som mätpunkt: når anropet triggern, vet vi att försöksgränsen släppte igenom det. Stoppas det före triggern med `För många försök`, vet vi att gränsen slog till.
- Allt sker i en transaktion som avslutas med `rollback`. Rapporten lämnas som undantag, som i S14.

**Varför vanliga användare inte kan påverkas:**
- Inga rättigheter ändras, och inbjudningstriggern är på hela tiden.
- Det som skrivs i transaktionen syns aldrig för andra sessioner: ett testhushåll med koden `BFT0X1` och rader i `join_attempts`. Allt rullas tillbaka.
- Testkontona är påhittade uuid:n utan rad i `auth.users`. `join_attempts.user_id` har ingen främmande nyckel. Bara testhushållets skapare läggs in i `auth.users`, eftersom `households.created_by` kräver det. Det sker inom transaktionen.
- Inga befintliga användares försök räknas, eftersom räknaren gäller per `user_id`.

### Testfall

| # | Fall | Förväntat |
|---|---|---|
| BF0 | Kontroll i transaktionen: `authenticated` saknar fortfarande `EXECUTE`; anrop med `set local role authenticated` | `42501 permission denied for function join_household` |
| BF1 | Inga uppgifter om inloggning | `Inte inloggad` |
| BF2 | Konto U: 10 fel koder | Alla ger `null`; 10 rader med `ok = false` |
| BF3 | Konto U, 11:e försöket med **rätt** kod | `För många försök…`; ingen rad med `ok = true`; ingen ny medlem |
| BF4 | Konto U, 12:e försöket med fel kod | `För många försök…`; antalet rader är fortfarande 10 (försöket registreras inte) |
| BF5 | Konto V (rent): rätt kod | Når triggern: `Inbjudningar är tillfälligt avstängda.` (gränsen gäller per konto) |
| BF6 | Konto W: 9 fel koder, sedan rätt kod | Når triggern (gränsen är ≥ 10, inte ≥ 9) |
| BF7 | Konto U efter att raderna flyttats 16 minuter bakåt i tiden | Rätt kod når triggern (15-minutersfönstret) |
| BF8 | Konto X: 10 rader med `ok = true`, sedan rätt kod | Når triggern (lyckade försök räknas inte) |
| BF9 | Konto Y: koden skriven med små bokstäver och mellanslag (`' bft0x1 '`) | Når triggern (koden normaliseras) |
| BF10 | Efter testet, i samma transaktion: triggern är på (`O`), rättigheterna oförändrade, antalet medlemmar oförändrat | Som före |

**Efterkontroll** (separat anslutning, som i S14): `fingerprint.sql` ska vara identisk med läget före. Det gäller data, policyer, rättigheter, funktioner och triggers. Dessutom: 0 sessioner kvar i öppen transaktion och inga lås kvar.

**Förväntade bieffekter:**
- `join_attempts_id_seq` går fram med 48, uppmätt lokalt (sekvenser rullas inte tillbaka, jämför A4). `households` och `auth.users` använder uuid och påverkas inte.
- Ett rapportundantag hamnar i databasloggen.
- Inga lås tas på `household_members`, eftersom ingen `alter table` görs.

**Vad alternativ A inte visar:** att gränsen nås via PostgREST som `authenticated`. Det kräver att `EXECUTE` är beviljad, alltså att join är öppen. Den delen ingår i S2-testet (alternativ D).

## 3. Andra sätt

| Alt | Hur | För | Mot |
|---|---|---|---|
| **B** | Som A, men i transaktionen skapas en tillfällig roll `agir_bf_test` (NOLOGIN) som får `EXECUTE`. Anropen görs med `set local role agir_bf_test`. | Prövar vägen genom en anroparroll, likt PostgREST | En `create role` och en `grant` görs, även om de rullas tillbaka och aldrig syns för andra. Kräver `CREATEROLE`, vilket inte är kontrollerat på staging. Ger knappt mer än A, eftersom funktionen är `security definer`. |
| **C** | Bara lokalt (produktionsschema + `907816b`, som i den lokala verifieringen) | Ingen påverkan på staging alls | Prövar inte stagingens faktiska objekt. Komplement, inte ersättning. |
| **D** | Vid S2, när spärren hävs: HTTP mot staging med ett testkonto, 11 försök via appens API | Hela kedjan, end-to-end | Kräver att join är öppen. Hör till S2, inte R1. |

Historiskt stöd: stagingrapporten (W17) visar att gränsen slog till vid integrationstester **före** AB-1. Det gällde dock ett tidigare läge och ersätter inte en verifiering nu.

**Rekommendation:**
1. Alternativ A nu, på staging. Det stänger reservationen för R1:s databaslogik.
2. Alternativ C som förkörning, samma skript lokalt först.
3. Alternativ D som obligatoriskt steg i S2, innan inbjudningar öppnas för användare.

## 4. Iakttagelser utanför testet (för kännedom, inga ändringar föreslås nu)

1. **Test 11.23 är för svagt formulerat.** Det godtar *vilket undantag som helst* (`r ? 'exception'`). Därför kunde det godkännas trots att join var spärrad. Föreslås till S2: kontrollera det exakta meddelandet `För många försök…`. Testlogiken ändras inte nu.
2. **Gränsen gäller per konto.** En angripare med många konton får 10 försök per konto och kvart. Om det räcker beror på hur stort kodutrymmet för inbjudningskoder är. Det bör bedömas före S2, till exempel med en gräns per IP i en edge function eller en global gräns.
3. **`join_attempts` saknar rensning** (R-8 i säkerhetsrapporten). Det påverkar inte testet.

## 5. Utkast till skript för alternativ A (körs inte utan godkännande)

```sql
-- BF: invite-code brute-force limit on staging. Never commits. Run as postgres via execute_sql on tsamgmiwvdcvwpdetexo.
begin;
do $$
declare
  U uuid := 'bf000000-0000-4000-8000-00000000000a';  -- plus V, W, X, Y in the same way
  hh uuid; m0 int; p int := 0; f int := 0; res text := '';
begin
  -- Fixture: one household with a known code and no members. The block trigger stays ON.
  insert into public.households (name, invite_code, created_by) values ('BF-test', 'BFT0X1', U) returning id into hh;
  select count(*) into m0 from public.household_members;
  -- BF0–BF10: one block per case (pattern below); each case adds to p/f and res.
  raise exception 'BFRESULT passed=% failed=% | %', p, f, res;  -- the transaction can never commit
end $$;
rollback;
```

Hela skriptet skrivs ut och körs först lokalt (alternativ C) när du godkänner förslaget. Varje fall i tabellen ovan blir då ett eget block. Det ser ut ungefär så här:

```sql
begin
  perform set_config('request.jwt.claims', json_build_object('sub', U, 'role', 'authenticated')::text, true);
  r := coalesce(public.join_household('BFT0X1', 'U')::text, 'null');
exception when others then r := 'ERR:' || sqlerrm;
end;
-- BF3 passes if r = 'ERR:För många försök. Vänta en stund och försök igen.'
```

**Godkännandet du behöver ge, i två steg:**
1. Lokal förkörning (påverkar ingen miljö).
2. Körning på staging `tsamgmiwvdcvwpdetexo`, en transaktion med rollback, plus efterkontroll.

## 6. Resultat av den lokala körningen (2026-12-08)

**Miljö.** Lokal testdatabas `s14dry`: produktionens schema + M1 + M2 + AB-1 från `907816b`. Det motsvarar stagingens slutläge efter S-1:
- `join_household` är identisk med M2, kontrollerat med md5 av funktionskroppen (`c8f20f46…`).
- Triggern `agir_r1_block_join` är på (`O`).
- `authenticated` saknar `EXECUTE`.

**Skript.** `bf.sql` i S-1-arbetsytan:
- En transaktion som avslutas med `rollback`.
- Hjälpfunktionerna ligger i ett eget schema `bf`, som också rullas tillbaka.
- Inga rättigheter ändras och triggern stängs inte av. Rapporten lämnas som undantag.
- Varje avslag registreras som `sqlstate` plus meddelande:
  - försöksgränsen: `P0001` `För många försök. Vänta en stund och försök igen.`
  - inbjudningsspärren: `42501` `Inbjudningar är tillfälligt avstängda.`

**Resultat: 12 godkända, 0 underkända, 12 totalt** (11 testfall plus kontrollen BF-D att avslagen går att skilja åt).

| # | Utfall |
|---|---|
| BF-D | Försöksgränsen och spärren ger olika `sqlstate` (`P0001` respektive `42501`) och olika meddelanden |
| BF0 | Som `authenticated`: `42501 permission denied for function join_household`. Inga försök registrerade |
| BF1 | Utan JWT och med JWT utan `sub`: `Inte inloggad`. Inget registrerat |
| BF2 | 10 fel koder: alla `null`, räknaren 1…10. Även det 10:e försöket behandlas |
| BF3 | 11:e försöket med **rätt** kod: avslag från försöksgränsen, ingen rad med `ok = true`, ingen ny medlem |
| BF4 | 12:e försöket med fel kod: avslag från försöksgränsen, fortfarande 10 rader |
| BF5 | Rent konto V med rätt kod: kommer förbi gränsen och stoppas av spärren |
| BF6 | Samma konto: med 9 fel släpps rätt kod förbi gränsen (spärren), det 10:e felet behandlas (`null`), därefter avslag från gränsen |
| BF7 | Fel som är 14 minuter gamla räknas (avslag från gränsen). Fel som är 16 minuter gamla räknas inte (spärren) |
| BF8 | 10 lyckade försök: förbi gränsen. Plus 9 fel: förbi gränsen. Plus det 10:e felet: avslag från gränsen |
| BF9 | `' bft0x1 '` och `'bFt0X1'` matchar (spärren). `' bft0x2 '` ger `null` och räknas som fel |
| BF10 | I transaktionen efter alla fall: triggern på, `authenticated`/`anon`/`public` utan `EXECUTE`, 0 nya medlemmar, inga andra användares försök berörda |

**Efterkontroll (separat anslutning).** Fingeravtrycken före och efter är identiska för data, policyer, rättigheter, funktioner och triggers. Dessutom:
- inget schema `bf`
- 0 testanvändare och 0 testhushåll
- `join_attempts` tom
- 0 sessioner kvar i öppen transaktion
- triggern på och `join_auth = false`

Enda skillnaden är `join_attempts_id_seq` (10 → 58), en förväntad bieffekt.

**Under arbetet.** Den första körningen avbröts av ett fel i skriptet (ett tvetydigt kolumnnamn, `ok`). Den rullades tillbaka, efterkontrollen visade inga kvarlämnade data och felet rättades. Testlogiken i R1 (`security.sql`) och produktionskoden är inte ändrade.

**Vad resultatet visar:** försöksgränsen i `join_household` fungerar enligt specifikationen i den databaslogik som R1 levererar. **Vad det inte visar:** samma sak på stagingens objekt (kräver beslut) och via appens API (S2, alternativ D).

## 7. Resultat på staging (2026-12-08, 11:15–11:16 UTC)

Körningen var godkänd i förväg, efter granskning av `bf.sql` mot `join_household` i M2.

**Kontroll före körning (11:15:44, pid 96027, bara läsning).** Alla villkor var uppfyllda:
- **Projekt:** `list_branches(owbfmtzlcbezfhpheyje)` visar `r1-staging` = `tsamgmiwvdcvwpdetexo`, inte standardgren. Databasvärden var stagingens.
- **R1-migreringar:** 30 migreringar, där de tre senaste kommer från S-1 (`r1_security_foundation_s1`, `r1_security_enforcement_s1`, `r1_security_enforcement_s1b`).
- **`join_household`:** md5 av funktionskroppen `c8f20f46…` = M2 i `907816b`. Rättigheter `{postgres=X, service_role=X}`, och `authenticated` och `anon` saknar `EXECUTE`.
- **Spärren:** `agir_r1_block_join` på (`O`) på `household_members`. Funktionen bakom är identisk med AB-1 (md5 `d98c706e…`).
- **Rester:** inga testscheman, ingen testkod och inga testanvändare eller testförsök fanns innan.

**Körning.** `bf.sql` (sha256 `5670e3d7…`) kördes oförändrad som ett enda `execute_sql`-anrop:
- `begin` … rapporten lämnas som undantag … `rollback`. Transaktionen avbröts av rapportundantaget och **rullades tillbaka**. Den kunde inte committas.
- Inga rättigheter ändrades, och spärren var på hela tiden.

**Resultat: 12 godkända, 0 underkända, 12 totalt.** Utfallet per fall är identiskt med den lokala körningen (tabellen i avsnitt 6):
- försöksgränsen: `P0001 För många försök…`
- spärren: `42501 Inbjudningar är tillfälligt avstängda.`
- I BF10 visades 6 medlemmar och 11 andra försök, oförändrat inne i transaktionen.

**Efterkontroll (11:16:44, separat anslutning pid 96047).** Allt i tabellen var identiskt med läget före körningen:

| Kontroll | Före = efter |
|---|---|
| Hushåll | 2, fingeravtryck `4213709e…` |
| Medlemmar | 6, fingeravtryck `99f05f30…` |
| `join_attempts` | 11 rader, fingeravtryck `0f6d3337…` |
| Funktioner | fingeravtryck `97dfd2a2…`, `join_household` oförändrad (`c8f20f46…`) |
| Triggers | fingeravtryck `9fd8d992…`, spärren på |
| Rättigheter och policyer | `4b8c687c…` och `320c1854…`, `authenticated`/`anon` utan `EXECUTE` |
| All data | `ecb18e10…`, 6 användare i `auth.users` |
| Rester | inget schema `bf`, 0 testhushåll, 0 testanvändare, 0 testförsök, 0 sessioner i öppen transaktion, 0 lås |
| Övrigt | 30 migreringar, 5 cron-jobb |

**Förväntade bieffekter:**
- **Sekvens:** `join_attempts_id_seq` 115 → 163 (**+48**), samma ökning som lokalt. Sekvenser rullas inte tillbaka. Det blir bara luckor i framtida id:n, och inga rader finns kvar.
- **Logghändelse:** rapportundantaget (`ERROR: P0001: BFRESULT passed=12 failed=0 total=12 …`, med texten för de 12 fallen) finns i stagingens Postgres-logg. Det är samma mekanism som för S14 (A6). Händelsen innehåller bara testresultatet och de påhittade test-id:na (`bf000000-…`). Den innehåller inga nycklar och inga uppgifter om riktiga användare.

**Slutsats.** Försöksgränsen i `join_household` fungerar enligt specifikationen på stagingens faktiska objekt i R1:s slutläge. Det gäller gränsen vid exakt 10 fel, att den gäller per konto, 15-minutersfönstret, att bara misslyckade försök räknas, normaliseringen av koder och kravet på inloggning. Reservationen i B9 kvarstår bara för vägen via appens API (S2).
