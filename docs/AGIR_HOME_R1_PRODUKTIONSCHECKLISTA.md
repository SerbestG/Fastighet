# Agir Home R1 – produktionschecklista (alternativ B)

Datum: 2026-12-08. Gren: `claude/agir-home-produktanalys`.

**Status:** förslag för godkännande (B7). **Ingenting är utfört.**

Checklistan ersätter körordningen i runbookens 4.3 och 4.5 när den har godkänts. Underlag finns i:
- `AGIR_HOME_R1_FORBEREDELSER.md`
- `AGIR_HOME_R1_ALTB_SAKER_SPARR.md`
- `AGIR_HOME_R1_ALTB_VERIFIERING.md`

## Fasta värden

| | Värde |
|---|---|
| Produktionsref | `owbfmtzlcbezfhpheyje` (Supabase), eu-north-1, Postgres 17 |
| Releasecommit | **`907816b682248181f7c515e5d4daffb2241ab970`** (tagg `r1-907816b` om den har godkänts). **Aldrig R1-grenens head.** |
| M1 | `supabase/migrations/20261208100000_r1_security_foundation.sql`, sha256 `c5f60ad2a3b0581f…` |
| M2 | `supabase/migrations/20261208100100_r1_security_enforcement.sql`, sha256 `afeff54ee2e0b0cb…` |
| M1 ned / M2 ned | `rollback/…foundation.down.sql` `041eea4ee31a00c5…` / `rollback/…enforcement.down.sql` `ddbe614dac60d54d…` |
| `agir-hub` R1 (v8) | `supabase/functions/agir-hub/index.ts` vid `907816b`, sha256 `b0da1a2e18bd929d…`, förväntad ezbr `1722268e…`, `verify_jwt=false` |
| `agir-hub` tillbaka (v7) | `rollback/agir-hub.v7.index.ts`, förväntad ezbr `13cade3e…` |
| AB-1 | `AGIR_HOME_R1_FORBEREDELSER.md` §2.2, sha256 `6cc16e28…` |
| Webbapp tillbaka | `dpl_5xN8AHYKYkXwZ4HS9Txevtnu4c5V` (fastighet-agir-home) |

**Regel före varje steg:**
1. `get_project owbfmtzlcbezfhpheyje`: status `ACTIVE_HEALTHY` och rätt ref.
2. Kontrollera filens sha256 mot tabellen ovan.
3. Stoppa vid minsta avvikelse.

Varje steg kräver att det föregående är **verifierat**.

---

## Checklista

| # | Steg | Verifieringspunkt | Förväntat resultat | Återställning |
|---|---|---|---|---|
| **P0** | Förutsättningar: B1, B2, B3, B6, B9 (S-1) och B7 stängda; taggen klar om P-B5 är godkänd. B9 är stängd med reservation: brute-force-skyddet för inbjudningar är verifierat i databasen på staging (BF 12/12), men inte via appens API. Det påverkar inte R1, där join är spärrad, men måste verifieras före S2. | Dokumenterade svar och godkännanden | Alla stängda | – (inget har ändrats) |
| **P1** | Vercel V1–V5 enligt runbook 4.2 (V4 bara om separat godkänd) | `filter_project_envs` för fastighet-agir-home. Ett nytt förhandsbygge. | Exakt 3 variabler (`VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY`, `AGIR_ALLOW_PRODUCTION`), alla bara i **Production**. Förhandsbygget slutar med ERROR (fail closed). | Ta bort de 3 variablerna; nollställ Ignored Build Step; V5 tillbaka. V4 går inte att ångra. |
| **P2.0** | AB-0: läsfrågor (runbook 4.5) och edge-loggar 24 h | Frågeresultat | `runner_hub = 0`, `hub_log_rows = 0`, 0 anrop till `/agir-hub`, `members = 2`, `last_join = 2026-12-04 13:57`, P-B1-raden oförändrad (`vuxen`, alla `true`), `join_auth = true`, `keys_auth_select = true` | – (bara läsning). **Avvikelse = stopp.** |
| **P2.1** | **AB-1** som ett enda `execute_sql`-anrop | Transaktionen går igenom utan undantag | Commit. Kontrollerna i transaktionen har bekräftat: ingen gammal nyckel kvar, nycklarna oläsbara, join inte körbar, triggern finns. | Vid undantag är ingenting ändrat. Vid behov att häva (bara på ditt beslut): `drop trigger`/`drop function`, `grant select …`, `grant execute …` (FORBEREDELSER §3.3). |
| **P2.2** | AB-2 SQL | Rättigheter, trigger, antal | `join_public/anon/auth = false`, `keys_anon/auth = false`, `join_guard = true`, `hub_keys = 24` (plus eventuella nya hushåll) | Upprepa P2.1 (idempotent) |
| **P2.3** | AB-2 HTTP med slumpad nyckel i rätt format | Statuskod och text | `agir-hub` med nyckel: **401 "Fel hubbnyckel"**. Utan nyckel: **401 "Hubbnyckel saknas"**. `agir-push` med nyckel: **401 "Fel hubbnyckel"**. | Upprepa P2.1. Kvarstår det → stopp. |
| **P3** | **M1** med `apply_migration` | `list_migrations`, objekt, policyer, AB-2 SQL | 16 migreringar; R1:s funktioner, tabeller och triggers finns; **39 policyer**; `join_guard = true`; rättigheterna fortfarande `false`; ägarens app fungerar som förut | Kör M1 ned (`execute_sql`), sedan AB-2 SQL igen. Spärrarna består; verifierat lokalt. |
| **P4** | `agir-hub` R1 (v8) deployas från filen vid `907816b`, `verify_jwt=false` | `list_edge_functions`, P2.3 igen | Version 8, ezbr `1722268e…`. Alla tre anropen ger 401 som i P2.3. | Deploya `rollback/agir-hub.v7.index.ts` och kontrollera att ezbr är `13cade3e…` |
| **P5** | **Webbappen**: `create_deployment` på fastighet-agir-home med **`gitSource.sha = 907816b682248181f7c515e5d4daffb2241ab970`** och `target=production` | 1) `list_deployments sha=907816b6…` 2) byggloggen 3) det publicerade paketet | 1) READY, `target=production`, `meta.githubCommitSha` exakt `907816b6…`. 2) Loggen visar "Supabase owbfmtzlcbezfhpheyje (PRODUCTION)". 3) Paketet innehåller produktionsref:en och ingen stagingref. | Annan sha eller fel → **återpublicera `dpl_5xN8AHYKYkXwZ4HS9Txevtnu4c5V` direkt** |
| **P6** | Röktest med ägarkontot (utförs av dig) | `security_events`, `command_denied`, skärmar | Inloggning OK. Lås OK. Upplåsning **kräver bekräftelse**. Larm på/av **kräver bekräftelse**. Låsläget visas bara som bekräftat efter rapport från enheten (inget optimistiskt läge). Konto → Anslut visar **ingen** hubbnyckel. Inga `command_denied` för ägaren. | Fel i lås- eller larmvisning eller obekräftad upplåsning → P5-återställning, sedan P4-återställning |
| **P6.1** | Kontroll av spärrarna i appen | Försök gå med från ett **testkonto utan medlemskap** (kod från ägaren) | Nekas, ingen ny rad (`members` fortfarande 2) | – (ingen ändring) |
| — | Runbookens steg 6 (hubbrelease) | – | **Hoppas över** (beslut 1) | – |
| **P7** | Övervaka i minst **24 h** efter P5 (AB-5-frågorna 2 gånger per dag) | AB-5 | Allt noll eller oförändrat; `join_guard = true` | Avvikelse → stopp; bedöm P5/P4-återställning |
| **P8** | **M2** med `apply_migration` | Direkt efteråt: AB-2 SQL | `join_auth = true` (M2 ger tillbaka rätten) **men** `join_guard = true`. Ett testanrop nekas med "Inbjudningar är tillfälligt avstängda.". 17 migreringar; **35 policyer**; triggern `agir_guard_household_state` finns. | Kör M2 ned, sedan P8.1. Spärren består hela tiden. |
| **P8.1** | AB-3: `revoke execute on function public.join_household(text, text) from public, anon, authenticated;` | AB-2 SQL | Alla rättigheter `false`; `join_guard = true` | Upprepa |
| **P8.2** | Röktest med ägaren igen (som P6) | Samma som P6 | Samma som P6 | M2 ned, sedan AB-4 |
| **P9** | Övervakning 48 h intensivt, sedan dagligen till S2 (AB-5) | AB-5-frågorna, edge-loggar, `security_events` | Inga `agir-hub`-anrop utom våra egna 401-kontroller; `members` oförändrat; rättigheter `false`; `join_guard = true`; inga oväntade `command_denied` | Avvikelse → rapport direkt; beslut om återställning |
| **P10** | Beslut om stagingbranchen (B6) | – | Enligt beslut | – |

---

## Återställningsregler

| Regel | Innehåll |
|---|---|
| **R-1: ordning vid full återställning** | M2 ned och sedan AB-4 → M1 ned → `agir-hub` v7 → webbappen `dpl_5xN8…`. Spärrarna BG1, BG2 och BG2-G **hävs aldrig** vid återställning. Det får bara ske genom återaktiveringen efter S2. |
| **R-2: efter varje M2 ned** | AB-4 (samma `revoke`), sedan AB-2 SQL. Fönstret är ändå stängt av BG2-G. |
| **R-3: återställning av backup eller PITR** | Om punkten ligger före P2.1 är alla spärrar borta och de gamla hubbnycklarna tillbaka. **Kör P2.1–P2.3 igen innan appen används.** |
| **R-4: hubbaktivitet** | Ett `agir-hub`-anrop med 200 under R1 = stopp och rapport. Det ska inte vara möjligt. |
| **R-5: medlemsbehörigheter** | Inga ändringar av befintliga medlemmars behörigheter i något steg. P2.0 och P9 kontrollerar att de är oförändrade. |
| **R-6: releasecommit** | Varje webbdeploy ska ha `meta.githubCommitSha = 907816b682248181f7c515e5d4daffb2241ab970`. Allt annat återställs direkt. |

## Verifierat i förväg

| Del | Var | Resultat |
|---|---|---|
| Spärrarna genom M1, M2, M2 ned, M2 igen, M1 ned | Lokalt, produktionsschema + filerna i `907816b` | 223 PASS / 0 FAIL |
| AB-1 som en enhet, körd två gånger, och R1 | Lokalt | 34 PASS / 0 FAIL |
| Hela körordningen med samma verktyg | Staging (S-1) | **Utfört 2026-12-08.** Spärren höll i alla lägen. B9 stängd med reservation (FORBEREDELSER §3.4–3.6) |
| Lås- och larmregression | Staging (S14), en transaktion, rollback | 128/130. Lås och larm 100 %. Brute-force-skyddet för inbjudningar (11.23) ej verifierat i S14 |
| Brute-force-skyddet för inbjudningar | Staging (BF), en transaktion, rollback | 12/12. Staging oförändrad. `join_attempts_id_seq` +48 (förväntat) |
