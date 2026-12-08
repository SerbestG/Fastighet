# Agir Home R1 – riskanalys och två lanseringsalternativ

Datum: 2026-12-08 · Gren: `claude/agir-home-produktanalys` · Bygger på `AGIR_HOME_R1_SAKERHETSVERIFIERING.md` och `AGIR_HOME_SAKERHETSPLAN.md`

**Status: analys, inget ändrat.** Ingen kod, inga migreringar, ingen merge och ingen produktionspåverkan. R1 är fortfarande `907816b`. De åtgärder som beskrivs här är förslag; varje produktionsåtgärd kräver ditt separata godkännande.

## 0. Motsägelsen och hur den löses

Säkerhetsplanen lade alla åtgärder efter R1, samtidigt som den beskrev en väg där hubben låser upp eller larmar av utan serverkontroll (F1), förstärkt av att nya medlemmar blir vuxna med alla behörigheter (F3). Det är en motsägelse **om R1 lanseras med de funktionerna påslagna**. Den här analysen visar att motsägelsen kan lösas på två sätt: antingen rättas bristerna i R1 (alternativ A), eller så lanseras R1 med funktionerna avstängda på ett sätt som servern upprätthåller (alternativ B).

Tre fakta styr bedömningen:

| Faktum | Källa | Betydelse |
|---|---|---|
| R1 försämrar ingenting. Alla brister nedan finns i produktion i dag, i större omfattning (där kan alla medlemmar skriva kommandon, larm och automationer direkt). | R1-säkerhetsrapporten §1; verifieringsrapporten 1.1 | Att skjuta upp R1 lämnar V1–V9 öppna. |
| I produktion finns 24 hushåll, varav **1** har fler medlemmar än ägaren (2 medlemmar). **0** hubbar kör, 0 anrop till `agir-hub` senaste dygnet. | Preflight 2.1 (läst 2026-12-07) | Exponeringen för F1 och F3 är i dag nästan noll. |
| **Utan hubb stoppar servern redan F1.** När automationer, scheman och scener körs av en telefon i ett hushåll går upplåsning och avlarmning via `setDevice`/`setAlarm` (`store.ts:990-994`) till servern med kanalen `automation`, som alltid nekas. | Kod; lokal DB (`security.sql` rad 311–313); staging (integration D6, E3) | F1 är en hubbrisk, inte en automationsrisk i allmänhet. |

## 1. Vilka brister måste åtgärdas före R1?

"Måste" betyder här: bristen ger en väg till upplåsning eller avlarmning **utan serverkontroll eller av fel person**, och den kan inte stängas av utan att något ändras.

| Brist | Måste hanteras före R1? | Motivering |
|---|---|---|
| **F1** Hubben utför upplåsning/avlarmning från egna automationer, scheman och scener | **Ja: åtgärdas (A) eller hubben stängs av (B)** | Enda kända vägen att låsa upp eller larma av helt förbi R1:s serverbeslut för ett hushåll som använder appen som avsett. |
| **F3** Ny medlem blir `vuxen` med `las` och `larm` | **Ja: åtgärdas (A) eller inbjudningar stängs av (B)** | Ger rätt att låsa upp och larma av (med bekräftelse) till den som får tag på inbjudningskoden, och i kombination med F1 en väg utan bekräftelse. |
| Övriga luckor L3–L9 | Nej | Se avsnitt 2. |

Ingen av bristerna kräver att R1:s övriga innehåll ändras.

## 2. Vilka brister kan säkert vänta till S2?

| Lucka | Varför den kan vänta | Villkor |
|---|---|---|
| L3 Rollen sätter inget tak på servern | Bara ägaren kan sätta roller och behörigheter (`set_member` kräver `is_owner`). Appens mallar ger gäster och barn varken `las` eller `larm`. Risken är att ägaren själv väljer fel. | — |
| L4 Kanalen anges av klienten; bekräftelsen bevisar inte en människa | Kräver ett giltigt konto med rätt behörighet. Utan F3 är det bara medlemmar ägaren själv gett `las`/`larm`. R1 loggar varje kritiskt kommando i `security_events`. | F3 hanterad |
| L5 Home Assistant-token i telefoner | Token skapas och delas av ägaren i Home Assistant; utanför Supabase även efter S2. | Dokumenterad rekommendation till ägare (avsnitt 5) |
| L6 Hubbnyckel i klartext, ej roterbar | Bara relevant när hubbar kör. | F1 hanterad; i B är hubbnycklarna ogiltiga |
| L7 Självrapporterad närvaro styr avlarmning | Utan hubb gäller bara telefonens väg, där servern kräver ägare/vuxen med `larm` som varit hemma senaste 15 min. | F3 hanterad (annars kan en ny "vuxen" uppfylla villkoret) |
| L8 Lokalt läge utan dialog | Ingen server inblandad; kräver ägarens Home Assistant-token. Gäller även efter R1 och S2. | — |
| L9 Agir tolkar "hemma"-frågor som kommando | I hushåll stoppas avlarmningen av dialogen och serverbekräftelsen. | — |
| D1/A1 Stegvis autentisering, D2, D3, A2–A4, M2–M4 | Förstärkningar ovanpå en fungerande grund. | — |

## 3. Kan R1 genomföras utan att aktivera den riskfyllda hubbfunktionaliteten?

**Ja, men att hoppa över hubbsteget räcker inte.** Tillägget kan redan i dag installeras från grenen `claude/exciting-hamilton-onhtmp`, och hubbfilen där är R1-hubben. Att inte göra runbookens steg 6 (versionshöjning) hindrar bara att *befintliga* installationer erbjuds en uppdatering, inte nya installationer eller manuellt startade hubbar.

**Tekniskt upprätthållet sätt:** göra hushållens hubbnycklar ogiltiga. Edge function `agir-hub` avvisar varje anrop vars nyckel inte finns i `household_hub_tokens` med 401 (`functions/agir-hub/index.ts:70-72`). Utan giltig nyckel kan ingen hubb, oavsett version eller installationssätt, hämta inställningar, automationer eller kommandon. En hubb som **startar** utan giltig nyckel stoppas redan vid första hämtningen (`main()` → `hamta()`, `hub/main.ts:518-519`) och utför inga automationer. En hubb som **redan kör** behåller däremot sitt senast hämtade läge i minnet och fortsätter köra det (`tick` fångar felet, `hub/main.ts:415`). Därför måste det först bekräftas att ingen hubb kör (B8); i dag kör 0.

| Konsekvens | Bedömning |
|---|---|
| Inga hubbar fungerar | Ingen förändring mot i dag (0 hubbar kör). |
| Automationer körs bara när en telefon har appen öppen | Som i dag. |
| Veckosammanfattningens reservväg från telefonen (`cloud/index.ts:192`) använder hubbnyckeln och slutar fungera tyst | Liten förlust. |
| Hubbinstruktionen under Konto visar ingen nyckel | Avsett: förhindrar installation. |
| Återställning | Nya slumpade nycklar skrivs in när S2:s hubbdel är klar. Gamla nycklar behövs inte (inga hubbar körs). |

Detta är en dataändring i produktion (en rad per hushåll), ingen kodändring och ingen ändring av R1. Den kräver ditt godkännande som produktionsåtgärd.

## 4. Kan nya medlemsinbjudningar eller behörigheter begränsas tillfälligt?

**Ja.** Två nivåer:

| Nivå | Hur | Upprätthålls av | Kommentar |
|---|---|---|---|
| Teknisk (rekommenderas) | Ta bort rätten att anropa `join_household` för inloggade användare (`revoke execute … from authenticated`). | Databasen | Ingen kan gå med i något hushåll. Befintliga medlemmar påverkas inte. **Måste göras om efter migrering 2**, eftersom den återger rättigheten (M2 rad 129), och efter en eventuell rollback av M2 (rollback rad 38). Mellan migrering 1 och 2 gäller den gamla funktionen utan hastighetsgräns, så spärren bör läggas redan i steg 2. |
| Organisatorisk | Ägare delar inte inbjudningskoder; ägaren sätter roll direkt efter varje anslutning. | Ingen | Räcker inte som ensam åtgärd. |

För det enda hushållet med fler medlemmar bör den andra medlemmens roll och behörigheter kontrolleras (läsfråga) och vid behov sättas explicit av ägaren i appen före R1.

## 5. Funktioner som måste vara avstängda eller begränsade under R1 (alternativ B)

| # | Funktion | Begränsning | Upprätthålls | Hävs när |
|---|---|---|---|---|
| BG1 | Agir Hub (tillägg och manuell) | Avstängd: hubbnycklar ogiltiga; runbookens steg 6 utförs inte | **Tekniskt** (edge function 401) | S2 steg 2 (H1, H2, H4, H5) validerat |
| BG2 | Gå med i hushåll | Avstängd: `join_household` ej körbar | **Tekniskt** (databasrättighet) | S2 steg 1 (M1–M3, M5) validerat |
| BG3 | Befintliga medlemmar | Ägaren kontrollerar roll och behörigheter för varje medlem | Organisatoriskt, verifieras med läsfråga | — |
| BG4 | Home Assistant-token i andra telefoner än ägarens | Rekommenderas inte | Organisatoriskt | S2 (D2) |
| BG5 | Hemma/borta-avlarmning | Får vara på; servern kräver ägare/vuxen med `larm`. Kan stängas av per hushåll (`autoNarvaro`) om du vill vara strängare. | Tekniskt (server) | — |

Allt annat i R1 fungerar som validerat på staging: lås, larm, bekräftelser, kanalspärrar, skyddstrigger, revisionslogg, telefonen som kör automationer.

## 6. Alternativ A – åtgärda nödvändiga brister före R1

**Innehåll (minsta nödvändiga):**

| # | Ändring | Var |
|---|---|---|
| A-1 | Hubben utför aldrig upplåsning eller avlarmning från egen logik (H1). Hemkomst-avlarmning med `kanLarma` behålls. | `hub/main.ts` → ny hubbfil |
| A-2 | Ny medlem får `gast` (eller `vuxen` med `las: false, larm: false`) och tidsgräns. | `join_household` i migrering 2, helst flyttad till migrering 1 så att den gäller direkt |
| A-3 (valfri) | Servern avvisar automationer, scheman och scener som låser upp eller larmar av (H2). | Skyddstriggern i migrering 2 |

**Konsekvenser:**

- Ny release-commit ersätter `907816b`. Nya sha256 för migrering 1/2, hubbfilen och edge function om den berörs; preflight och runbook uppdateras.
- Hela stagingvalideringen körs om: DB-tester (130 + nya), integration, e2e med hubb, `r1-ui` och `r1-lock-ui` 5 gånger vardera, rollback.
- Staging-branchen `r1-staging` måste finnas kvar (kostar per timme).

## 7. Alternativ B – R1 som det är, med tekniskt upprätthållna begränsningar

**Innehåll:** R1 exakt som `907816b`, plus BG1–BG5. Tre tilläggssteg i körordningen (förslag, ändrar inte R1-planen förrän du godkänner):

| När | Steg | Kontroll |
|---|---|---|
| Före steg 2 (migrering 1) | BG1: gör hubbnycklarna ogiltiga. BG2: ta bort `execute` på `join_household` från `authenticated`. | Anrop till `agir-hub` med en tidigare nyckel ger 401; `has_function_privilege('authenticated', 'public.join_household(text,text)', 'execute')` = false |
| Steg 6 | Utförs **inte** (ingen hubbrelease). | `config.yaml` oförändrad |
| Direkt efter steg 7 (migrering 2) | BG2 igen (M2 återger rättigheten). | Samma kontroll som ovan |
| Vid rollback av M2 | BG2 igen. | Samma |
| Löpande till S2 | Övervakning: inga `agir-hub`-anrop, inga nya rader i `household_members`. | Läsfrågor |

## 8. Jämförelse

| Kriterium | Alternativ A | Alternativ B |
|---|---|---|
| **Säkerhet vid lansering** | F1 och F3 rättade i koden. Hubb och inbjudningar kan användas säkert. | F1 och F3 **otillgängliga**: ingen hubb kan köra, ingen kan gå med. Samma skydd för hushållen som A, så länge begränsningarna gäller. |
| **Säkerhetsrisk i genomförandet** | Ändrar en validerad release; ny kod i hubb och migrering kan ge nya fel. Mitigeras av full omvalidering. | R1 oförändrad. Två små produktionsåtgärder; risken är att BG2 glöms efter migrering 2 (mitigeras av kontrollsteget). |
| **Användarpåverkan** | Ingen begränsning. Nya medlemmar börjar som gäster och måste uppgraderas av ägaren. | Ingen hubb (som i dag). Inga nya medlemmar förrän S2 steg 1 (i dag har 1 hushåll fler än en medlem). Veckosammanfattningens reservväg upphör. |
| **Teknisk komplexitet** | Medel: ändringar i hubb och migrering, nya tester, uppdaterade hashar och runbook. | Låg: två SQL-/dataåtgärder och kontroller; inga kodändringar. |
| **Tid till R1** | Cirka 1,5–2 veckor (utveckling 2–3 dagar, omvalidering på staging 3–4 dagar, dokumentation och granskning 2 dagar). | Ingen fördröjning utöver blockerarna B1–B7. Tilläggsstegen tar under en timme. |
| **Tid till full funktion** | Vid R1. | När S2 steg 1–2 är validerat och driftsatt: cirka 3–4 veckor efter R1. |
| **Påverkan på S2** | S2 krymper (H1, M1 redan gjorda). | S2 steg 1–2 blir villkor för att häva begränsningarna. |
| **Återställbarhet** | Som R1 (rollback verifierad), men måste omverifieras. | Som R1; begränsningarna hävs med nya nycklar och `grant execute`. |

## 9. Rekommendation

**Alternativ B**, med S2 steg 1 (medlemsbehörigheter) och steg 2 (automationer och hubb) som nästa leverans.

Skäl:
1. R1 stänger nio kända hål som är öppna i produktion i dag; varje vecka utan R1 lämnar dem öppna.
2. Med hubben och inbjudningarna tekniskt avstängda finns ingen känd väg för hushållen till upplåsning eller avlarmning förbi serverbeslutet, och ingen ny person kan få `las` eller `larm` utan att ägaren själv ger det. Det motsvarar säkerheten i A.
3. Användarpåverkan är nära noll med dagens produktion: inga hubbar kör och bara ett hushåll har fler medlemmar.
4. A öppnar en validerad release igen och fördröjer R1 med cirka två veckor för funktioner som ingen använder i dag.

A är att föredra om hubbar eller nya medlemmar behövs **vid** lanseringen, till exempel för en kundinstallation som redan är planerad.

## 10. Kvarvarande blockerare (uppdaterad)

B1, B2, B3, B4, B6 och B7 gäller oförändrat (`AGIR_HOME_R1_SAKERHETSVERIFIERING.md` §7). Ändringar:

| # | Blockerare |
|---|---|
| **B5** (ersätts) | **Ditt val mellan alternativ A och B.** Vid B: godkännande av produktionsåtgärderna BG1 och BG2 och tilläggsstegen i avsnitt 7. |
| **B4** | Vid B behövs beslutet först inför S2 steg 2 (ingen hubbrelease i R1). |
| **B8** (ny) | Läsfråga före R1: roll och behörigheter för medlemmarna i det enda hushållet med fler än en medlem, och bekräftelse att inga hubbar har anslutit sedan 2026-12-07. |

> **Uppdatering 2026-12-08:** B8 är genomförd, se `AGIR_HOME_R1_ALTB_VERIFIERING.md`. Där finns också den uppdaterade blockerarlistan (§8) och runbookens nya avsnitt 4.5.
