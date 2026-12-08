# Agir Home – säkerhetsplan efter R1

Datum: 2026-12-08 · Gren: `claude/agir-home-produktanalys` · Bygger på `AGIR_HOME_R1_SAKERHETSVERIFIERING.md`

**Status: plan, ingen implementation.** R1 är fryst på `907816b` och ändras inte. Inga migreringar, merges eller produktionsändringar. Atmosfär-arbetet hålls separat och berörs inte av planen. Allt i planen är märkt **Efter R1** och genomförs först efter ditt godkännande, i en egen säkerhetsrelease (här kallad **S2**) med egen stagingvalidering.

> **Komplettering 2026-12-08:** om alla åtgärder verkligen kan vänta till efter R1 beror på hur R1 lanseras. Se `AGIR_HOME_R1_RISKANALYS_ALTERNATIV.md`: antingen rättas F1 och F3 före R1 (alternativ A), eller lanseras R1 med hubben och inbjudningarna tekniskt avstängda tills S2 steg 1–2 är klara (alternativ B).

## 0. Omfattning

Planen omfattar **endast** fyra områden:

| # | Område | Mål |
|---|---|---|
| 1 | Dörrlås | Säker behörighetskontroll och upplåsning; inga direktanrop som kringgår appens regler. |
| 2 | Larm | Säker till- och frånkoppling; gäster utan larmbehörighet; inga obehöriga kommandon. |
| 3 | Automationer och hubb | Automationer och hubben kan inte kringgå behörighetskontrollerna för lås och larm. |
| 4 | Medlemsbehörigheter | Nya medlemmar får inte automatiskt fullständiga vuxenbehörigheter. |

**Utanför omfattningen (beslut 2026-12-08):** vattenventilen (tidigare F2). Ingen utredning, utveckling eller implementation planeras. Även ljus, värme, laddbox, kamera, energi och Agirs allmänna språkförståelse ligger utanför denna plan, utom där de rör lås eller larm.

## 1. Utgångsläge: vad R1 ger och vad som återstår

R1 (när det är driftsatt) ger en serverbaserad behörighetskontroll för alla kommandon som passerar Supabase: medlemskap, behörighet `las`/`larm`, serverutfärdad engångsbekräftelse för upplåsning och avlarmning, kanalspärr för vägg/röst/automation, skyddstrigger för inställningsklumpen, ny kontroll när hubben hämtar ett kommando, revisionslogg och hastighetsgränser (verifierat lokalt och på staging, inte i produktion).

Återstående luckor inom de fyra områdena:

| Id | Lucka | Område | Källa |
|---|---|---|---|
| L1 | Hubbens egna automationer, scheman och scener utförs direkt mot Home Assistant utan serverbeslut; de kan låsa upp (`{ on: false }`, `plug-off:<lås>`) och larma av (`alarm: 'off'`). | 3 (1, 2) | F1; `hub/main.ts:103-110, 146-148, 211, 425` |
| L2 | Ny medlem blir `vuxen`, och saknade behörigheter räknas som tillåtna (`coalesce(…, true)` i `agir_authorize`, `agir_authorize_alarm`, `can_camera`, `set_member`). | 4 | F3; M2 rad 123–124 |
| L3 | Rollen styr inte vad behörigheterna får vara. En `gast` eller ett `barn` kan ha `las` och `larm` om behörigheterna sätts så (servern kontrollerar bara `perms`, mallarna finns bara i klienten, `Lists.tsx:113-117`). | 4 (1, 2) | Kod |
| L4 | Kanalen (`app`, `ai`, `wall`, `voice`, `automation`) anges av klienten själv. En modifierad klient med användarens inloggning kan påstå `app` och själv begära och använda bekräftelsen. Bekräftelsen skyddar mot misstag, inte mot ett stulet konto eller en manipulerad klient. | 1, 2 | `agir_authorize(p_channel)` |
| L5 | Den som har Home Assistant-token i sin telefon kan styra lås och larm direkt i Home Assistant, utan Supabase. | 1, 2 | `devices/index.ts`, `Anslut.tsx` |
| L6 | Hubbnyckeln lagras i klartext, kan inte roteras och ger hubbens rättigheter: rapportera "bekräftat låst" och hämta kommandon för hushållet. | 1, 3 | `household_hub_tokens`; `functions/agir-hub` |
| L7 | Hubbens avlarmning vid hemkomst bygger på närvaro som telefonen rapporterar själv. | 2, 3 | F5 |
| L8 | Utan aktivt hushåll finns ingen dialog för upplåsning eller avlarmning. | 1, 2 | F4; `store.ts:339-343, 927-933` |
| L9 | Agir tolkar frågor som innehåller "hemma" som kommandot Hemma, som larmar av (i hushåll fångas det av bekräftelsen). | 2 | `intents.ts:140` |

## 2. Planerade åtgärder per område

Komplexitet: S (dagar), M (1–2 veckor), L (3+ veckor). Alla åtgärder är **Efter R1**.

### 2.1 Dörrlås

| Id | Åtgärd | Löser | Var | Komplexitet | Risk vid införande |
|---|---|---|---|---|---|
| D1 | **Stegvis autentisering för upplåsning.** Bekräftelsen kräver en färsk inloggningshandling (enhetens biometri/PIN via WebAuthn, eller lösenord) som servern verifierar innan `request_confirmation` utfärdas. Gör bekräftelsen till ett bevis för att *personen* godkände, inte bara klienten. | L4 | Server (ny tabell för WebAuthn-nycklar + kontroll i `request_confirmation`), klient (dialogen) | L | Medel: inloggningsflöden, äldre telefoner utan WebAuthn behöver en reserv |
| D2 | **Home Assistant-token bara hos ägaren.** I hushållsläge är hubben den enda vägen till lås och larm. Anslut-skärmen kräver ägarrollen och varnar; en telefon i ett hushåll med aktiv hubb använder inte lokal token för lås och larm. Dokumenterad rekommendation: skapa en separat HA-användare för hubben och dela aldrig ägarens token. | L5 | Klient, dokumentation | M | Låg–medel: hem utan hubb förlorar lokal styrning av låset från andra telefoner än ägarens |
| D3 | **Roterbar och hashad hubbnyckel.** Nyckeln lagras hashad; ägaren kan skapa en ny, varvid den gamla slutar fungera. Hubbens rapport "bekräftat låst" och hämtning av kommandon kräver giltig nyckel och loggas. | L6 | Server (tabell + edge function), app (Konto), hubb | M | Medel: alla hubbar behöver ny nyckel vid byte; övergång med båda formaten |
| D4 | **Samma upplåsningsdialog utan hushåll** (lokalt läge). | L8 | Klient | S | Låg |
| D5 | **Tester:** upplåsning med fel kanal, med återanvänd bekräftelse, utan stegvis autentisering, av gäst/barn, efter utgången medlemskap, via hubbnyckel som roterats bort. | — | DB-tester, stagingtester | M | — |

### 2.2 Larm

| Id | Åtgärd | Löser | Var | Komplexitet | Risk vid införande |
|---|---|---|---|---|---|
| A1 | **Stegvis autentisering även för avlarmning** (samma mekanism som D1). | L4 | Server, klient | Ingår i D1 | Som D1 |
| A2 | **Gäster kan aldrig ändra larmet**: rollen `gast` får aldrig `larm`, oavsett `perms` (se M3). Barn får larm på men inte av, om du vill det (beslutspunkt). | L3 | Server (`agir_authorize_alarm`) | S | Låg |
| A3 | **Avlarmning vid hemkomst kräver mer än självrapporterad närvaro**, t.ex. att telefonen också bekräftat via appen inom kort tid, eller att funktionen är avstängd som standard och slås på av ägaren. | L7 | Server (`hub_presence`), hubb | M | Medel: färre automatiska avlarmningar, fler manuella |
| A4 | **Agir larmar inte av på frågor.** Meningar med frågeform eller utan tydligt kommando ("Är någon hemma?") besvaras i stället för att köra scenen Hemma. | L9 | Klient (`intents.ts`) | S | Låg |
| A5 | **Tester:** gäst/barn försöker larma av, avlarmning via vägg/röst/automation/hubb, frågor till Agir, presence utan verifiering. | — | DB-, enhets- och stagingtester | M | — |

### 2.3 Automationer och hubb

| Id | Åtgärd | Löser | Var | Komplexitet | Risk vid införande |
|---|---|---|---|---|---|
| H1 | **Hubben utför aldrig upplåsning eller avlarmning från egen logik.** I hubbens `set()`/`applyScene()`/`runAction()`: `{ on: false }` till ett lås och `alarm: 'off'` stoppas och loggas, oavsett om de kommer från automationer, scheman, scener eller knappar. Låsning och tillkoppling tillåts. Enda undantaget: hemkomst-avlarmning enligt A3. | L1 | Hubb (ny hubbrelease) | S–M | Låg: dagens gränssnitt erbjuder inte dessa åtgärder |
| H2 | **Servern avvisar lås- och larmavstängning i inställningsklumpen.** Skyddstriggern (M2) utökas: automationer, scheman, egna scener och knappar som innehåller upplåsning av ett lås eller `alarm: 'off'` sparas inte (samma mönster som dagens spärr: tidigare värde återställs och händelsen loggas). | L1 | Server (migrering) | M | Medel: befintliga egna scener med `alarm: 'off'` måste hanteras (kontrolleras med en läsfråga före införande) |
| H3 | **Kritiska kommandon bara via servern.** Om en automation någon gång ska få låsa upp eller larma av, ska det ske som ett `command_device`/`set_alarm_mode` med kanalen `automation` och avslås enligt R1:s regler; hubben gör inga sådana anrop direkt mot Home Assistant. | L1 | Hubb, server | Ingår i H1/H2 | — |
| H4 | **Hubbens releasekanal** enligt beslut B4 (rekommenderat: separat releasegren från en fast commit). Krävs för att H1 och D3 ska kunna levereras kontrollerat. | — | Förråd, tillägg | S | Låg |
| H5 | **Tester:** hubb med mock-HA får en automation, ett schema och en scen som försöker låsa upp och larma av; inget anrop får nå HA. Servern avvisar samma innehåll i klumpen. | — | Stagingtester (befintlig mock-HA) | M | — |

### 2.4 Medlemsbehörigheter

| Id | Åtgärd | Löser | Var | Komplexitet | Risk vid införande |
|---|---|---|---|---|---|
| M1 | **Ny medlem utan vuxenbehörighet.** `join_household` lägger in en ny medlem som `gast` (eller en ny roll "väntande") med tidsgräns och tomma behörigheter. Ägaren får en notis och väljer roll. | L2 | Server (migrering), app (Behörigheter) | M | Medel: en ny familjemedlem kan inget förrän ägaren godkänt; kräver tydligt gränssnitt |
| M2 | **Neka som standard.** Saknade behörigheter räknas som **nekade** i `agir_authorize`, `agir_authorize_alarm`, `can_camera` och `set_member`. Befintliga medlemmar får sina nuvarande effektiva behörigheter utskrivna explicit innan ändringen, så att ingen förlorar något. | L2 | Server (migrering + backfill) | M | Medel: kräver backfill och kontroll att varje befintlig medlem behåller samma effektiva rättigheter |
| M3 | **Rollen sätter ett tak.** Servern begränsar: `gast` aldrig `las`/`larm`; `barn` aldrig `las`/avlarmning (beslutspunkt); `vuxen` allt utom ägaråtgärder. Klientens mallar blir bara förval inom taket. | L3 | Server (`set_member`, `agir_authorize*`) | S–M | Låg–medel |
| M4 | **Inbjudan med roll.** Ägaren väljer roll när koden/länken skapas; koden är engångs och har en giltighetstid. | L2 | Server, app | M | Medel |
| M5 | **Tester:** anslutning ger inga vuxenrättigheter; backfill bevarar befintliga rättigheter; tak per roll; utgången inbjudan. | — | DB-tester, stagingtester | S–M | — |

## 3. Ordning och beroenden

| Steg | Innehåll | Beror på |
|---|---|---|
| 0 | R1 i produktion enligt befintlig runbook, inklusive beslut B1–B7. Under R1 gäller: ingen hubb installeras i hushåll med andra vuxna än ägaren (K10). | Ditt godkännande |
| 1 | **Medlemmar:** M2 (neka som standard med backfill), M1, M3, M5 | R1 M2-migreringen driftsatt (bygger på dess `join_household`) |
| 2 | **Automationer och hubb:** H4, H1, H2, H5 | H4 före H1 (releasekanal); H2 bygger på R1:s skyddstrigger |
| 3 | **Larm:** A2, A4, A3, A5 | Steg 1 (rolltak) |
| 4 | **Dörrlås:** D4, D2, D3, D5 | D3 kräver hubbrelease (steg 2) |
| 5 | **Stegvis autentisering:** D1/A1 | Steg 1–4; beslut om metod (WebAuthn eller lösenord) |
| 6 | Stagingvalidering av hela S2, rollback-test, därefter produktionsplan på samma sätt som R1 | Steg 1–5 |

Steg 1 och 2 ger mest skydd per insats: de stänger vägen "ny medlem → vuxen → automation som låser upp via hubben". Grov tidsåtgång för en utvecklare: steg 1–4 cirka 4–6 veckor, steg 5 cirka 2–3 veckor, steg 6 cirka 1 vecka.

## 4. Beslutspunkter

| # | Beslut |
|---|---|
| P1 | Roll för nya medlemmar: `gast` med tidsgräns, eller en ny roll "väntande". |
| P2 | Ska barn få slå på larmet (men inte av)? |
| P3 | Hemkomst-avlarmning: avstängd som standard, eller kräva extra bekräftelse (A3)? |
| P4 | Metod för stegvis autentisering: WebAuthn (biometri/PIN) med lösenord som reserv, eller bara lösenord. |
| P5 | Ska lokal Home Assistant-token tillåtas för andra än ägaren i hushållsläge (D2)? |

## 5. Påverkan av att vattenventilen stryks

| Fråga | Svar |
|---|---|
| Beror R1 på något om vattenventilen? | **Nej.** R1:s migreringar, edge function, hubb och tester innehåller inget som förutsätter en ändring av ventilen. R1 ändras inte. |
| Beror någon kvarvarande åtgärd på F2? | **Nej.** F1 (hubbens automationer) och F3 (standardroll) är oberoende av ventilen. Exemplen i F1 gäller lås och larm. |
| Påverkas blockerarna inför R1? | B5 omfattar nu bara F1 och F3. Inga andra blockerare påverkas. |
| Påverkas tidigare slutsatser? | Faktaläget är oförändrat: ventilen kan fortfarande öppnas och stängas av alla medlemmar, även gäster, utan bekräftelse, och Agir reagerar på ordet "vatten". Det som ändras är att detta inte längre ingår i någon planerad åtgärd; det är ett medvetet kvarstående beteende. Analysdokumenten är uppdaterade så att ventilen inte står kvar i åtgärdsförslag (produktanalysen U3 och T3, verifieringsrapportens F2 och B5). |
| Påverkas läckageskyddet? | **Nej.** Hubbens automatiska stängning av ventilen vid läcka (`water-off`) och appens läckagelarm är oförändrade och ligger utanför planen. |
| Påverkar strykningen områdena 1–4? | **En gränsdragning:** M2 ("neka som standard") och M3 ("rolltak") ändrar bara behörigheterna `las`, `larm` och, där det följer av funktionerna, `ljus`, `varme`, `kamera`, `ladd`. Ventilen har ingen behörighetsnyckel och påverkas därför inte. Planen inför ingen ny behörighet för ventilen. |

## 6. Vad som inte ändras nu

- R1 (`907816b`) och dess runbook.
- `claude/exciting-hamilton-onhtmp` (står på `611045e`).
- Atmosfär-arbetet.
- Vercel, Supabase, edge functions och hubben.
