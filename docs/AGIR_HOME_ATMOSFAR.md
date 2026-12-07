# Agir Home – Atmosfär som permanent identitet

Analys och plan innan implementation. Allt arbete sker i frontend (`agir-home/src`), på grenen
`claude/exciting-hamilton-onhtmp`. Inga produktionsdeployer, inga migrationer, inga ändringar i
Supabase, Edge Functions, API-kontrakt eller säkerhetslogik.

## 1. Beslut som ligger fast

| Beslut | Innebörd i koden |
|---|---|
| Ny navigation: Hem · Rum · **Agir** · Energi · Mer | `TabBar.tsx` byggs om. Styrning (scener, scheman, knappar, automationer) flyttar in i Agir. `/automation` finns kvar som route så att gamla länkar och tester fungerar. |
| Atmosfär som standard, automatiskt Gryning/Skymning | `tema: 'auto'` löser redan till `gryning`/`skymning` (`theme.ts`). Nytt: ett levande bakgrundslager som räknas fram ur husets verkliga läge. |
| Inter Tight som primärt typsnitt | Paketet `@fontsource/inter-tight` finns och laddas redan (300–600). Montserrat/Outfit/Space Grotesk behålls bara för de äldre temana. |

## 2. Hur konceptet passar i kodbasen

**Det som redan bär konceptet**

- `theme.ts` + `data-tema` på `<html>`: teman är rena CSS-variabler. Atmosfär kan byggas helt som ett tema plus ett bakgrundslager.
- `router.ts` använder redan View Transitions API (`document.startViewTransition`, avstängt vid reducerad rörelse). Delade element mellan Hem → Rum går därför att lägga till med `view-transition-name`, utan nytt bibliotek.
- `state/visning.ts` (`vantarPa`) och `lasVisning` ger redan ärlig status: bekräftad, väntar, okänd. Alla nya komponenter läser status därifrån, aldrig från egen optimistisk logik.
- Verkliga data finns för allt som Atmosfär ska reagera på: `sunTime()` (sol upp/ned), tända lampor (`devices`), `alarm`, spotpris (`priceHours()`, med flaggan för reservpris), effekt (`effektDelad`: uppmätt/uppskattat), utetemperatur (`outdoor`).

**Det som skaver**

- `styles.css` (1 130 rader) har flera historiska lager, bl.a. `!important` på `.kort`/`.ruta`. `design.css` vinner i dag genom att ligga sist och skopas med `:is([data-tema=gryning],[data-tema=skymning])`. Det fungerar men gör nya komponenter sköra.
  → Nya komponenter får egna klassprefix (`at-`) och läser bara tokens. Äldre skärmar lämnas på det glasade lagret tills de byggs om.
- `Agir.tsx` blandar samtalslogik (röst, intents, bekräftelser) med layout.
  → Logiken lyfts ut till en hook (`useSamtal`) som delas av helsidan `/agir` och Agir-arket. Intents och bekräftelser (`handle`, `Reply.confirm`) rörs inte.
- `PlanScreens.tsx` har redan en `Siffra`-komponent. Den nya rullande siffran heter därför `Tal` för att undvika namnkrock.
- Vägg (`/vagg`) importerar `RumsRuta` och `SnabbRuta` från `Hem.tsx`. Exporterna behålls oförändrade.

## 3. Komponentstruktur

```
src/
  design.css                 tokens: färg, typ, radie, rörelse, glasnivåer + fallback utan glas
  state/
    atmosfar.ts              ren funktion: husets läge → atmosfär (fas, ljus, larm, pris). Enhetstestad.
    visning.ts               (finns) vantarPa / vantarPaNagon
  components/
    atmos/
      Atmosfar.tsx           fast bakgrundslager, sätter CSS-variabler från atmosfar()
      Yta.tsx                glasyta i tre nivåer (1 svag, 2 kort, 3 ark)
      Tal.tsx                rullande siffra (tabular-nums, respekterar reducerad rörelse)
      Status.tsx             statusprick + text: bekräftad / väntar på bekräftelse / ingen kontakt
      Ark.tsx                halvark (bottom sheet): drag för att stänga, fokusfälla, Esc
      AgirOrb.tsx            Agirs närvaro: andas, färgas av atmosfären, visar när något behöver uppmärksamhet
    TabBar.tsx               Hem · Rum · [AgirOrb] · Energi · Mer
    Bekrafta.tsx             samma API (fraga) och samma roll/knappar, nytt utseende som ark
  agir/
    useSamtal.ts             röst, text, svar, bekräftelser (utlyft ur Agir.tsx)
    narvaro.ts               vad Agir lägger märke till just nu, ur verkligt läge (dörr, fönster, läcka, pris, lampor)
  screens/
    AgirArk.tsx              arket som orben öppnar: iakttagelser, förslag, röst/text, genvägar till Styrning
    Agir.tsx                 helsidan: närvaro, samtal, Styrning, logg
    Hem.tsx, Rum.tsx         byggs på Yta/Tal/Status, delade element mot rummet
    PlanScreens.tsx          Energi (dygnsband) och Säkerhet (dörr, larm, sensorer) byggs om
```

## 4. Filändringar

| Fil | Ändring | Risk |
|---|---|---|
| `src/design.css` | Tokens för typ, radie, rörelse, glasnivåer. `@supports not (backdrop-filter)` och `prefers-reduced-transparency` ger tät yta. | Låg |
| `src/state/atmosfar.ts` (ny) | Ren funktion + enhetstester (`tests/atmosfar.test.ts`). | Låg |
| `src/agir/narvaro.ts` (ny) | Iakttagelser ur verkliga enheter. Föreslår bara åtgärder som redan finns. Upplåsning och avlarmning går alltid via befintliga flöden med bekräftelse. Enhetstestad. | Medel: får aldrig hitta på status. |
| `src/components/atmos/*` (nya) | Grundkomponenter. | Låg |
| `src/components/TabBar.tsx` | Ny ordning, orb i mitten. Inga `role="tab"` i navigationen (Energi-testet räknar flikar). | Medel: e2e |
| `src/App.tsx` | Atmosfär-lagret, Agir-arket, `TAB_PATHS`. Routes behålls. | Låg |
| `src/screens/Agir.tsx` | Använder `useSamtal`. Selektorerna `.agir-input`, `.agir-rubrik`, `.agir-svar` och `.agir-bekrafta` behålls. Styrning flyttas hit. | Medel: e2e |
| `src/screens/Meny.tsx` | Styrning tas bort ur Mer (finns i Agir). `/automation` renderas fortfarande. | Låg |
| `src/screens/Hem.tsx`, `Rum.tsx` | Nya komponenter. `.hem5-scener .scenchip` och alla `aria-label` på dörr, larm och ljus behålls. | Medel |
| `src/screens/PlanScreens.tsx` | Energi: dygnsband där uppmätt och uppskattat syns var för sig, och reservpris märks. Säkerhet: ny layout, samma `tryckLas`/`setAlarm`/`lasVisning`. Periodflikarna (4 st `role=tab`) behålls. | Medel |
| `src/components/Bekrafta.tsx` | Endast utseende. `fraga()`, `role="dialog"`, `aria-modal`, "Avbryt" och `button.knapp-fylld` oförändrade. | Låg, men kritisk: testas i staging-sviten. |
| `src/assets/rum/*.jpg` | Nya interiörfoton i högre upplösning (1600 px bredd). Licens och källa i `src/assets/rum/KALLOR.md`. | Låg: storlek (lazy-loading, `decoding=async`). |
| `src/screens/Flows.tsx` | Välkomstflödet: huset "vaknar". Texterna "Kom igång", "Fortsätt" och "Öppna mitt hem" samt `#fornamn` behålls. | Låg |

**Rörs inte:** `src/cloud*`, `src/state/store.ts` (logik), `hub/`, `supabase/`, Edge Functions, `lasLage`/`tryckLas`/`kritiskEnhet`, `optimistic()`, intents i `src/agir/intents.ts`, CI och byggskydd (`cloud-guard.mjs`).

## 5. Risker och motåtgärder

1. **Ärlighet i status.** Atmosfären och Agirs iakttagelser får bara läsa bekräftat läge. Väntande ändringar visas som väntande, och lås är aldrig optimistiska. Enhetstester låser det: en lampa som bara är begärd räknas inte som tänd i atmosfären.
2. **Säkerhetsflöden.** Agir-arket kan föreslå *låsa* och *larma på*. Upplåsning och avlarmning går bara via `setDevice`/`setAlarm` → `kritiskEnhet` → `Bekrafta`. Inga nya vägar.
3. **Testselektorer.** Selektorerna i `agir-2.0.cjs`, `smoke.cjs` och staging-sviterna inventeras före varje fas. Behöver en selektor ändras, ändras testet i samma commit med motivering.
4. **Prestanda.** `backdrop-filter` på många ytor är dyrt på äldre telefoner. Glas används bara på ytor som ligger över bild eller atmosfär. Bakgrunden animeras med `opacity`/`transform`, aldrig med layout, och står still vid `prefers-reduced-motion`.
5. **Stöd för View Transitions.** Saknas det (Firefox, äldre Safari) byter sidan utan animation, som i dag.
6. **Äldre CSS-lager.** Nya komponenter använder prefixet `at-` och ärver inte de gamla `!important`-reglerna. Städningen av `styles.css` görs först när alla skärmar är flyttade, så att inget går sönder halvvägs.
7. **Bildlicenser.** Endast foton med licens som tillåter kommersiell användning utan krav (Unsplash License). Källa och fotograf noteras.
8. **Tillgänglighet.** Kontrast AA i båda temana, träffytor minst 44 px, synligt fokus, `aria-live` för Agirs svar.

## 6. Implementeringsordning (en commit per steg, tester efter varje)

1. **Grund:** tokens, `atmosfar.ts` + tester, komponenterna `Yta`, `Tal`, `Status`, `Ark` och `AgirOrb`.
2. **Atmosfär + navigation:** bakgrundslagret, ny flikrad med orben i mitten och Agir-arket (`narvaro.ts` + tester, `useSamtal`). Styrning flyttas in i Agir.
3. **Hem och Rum:** nya foton, delade element Hem → Rum och ett enhetligt gestspråk (tryck = av/på, håll in = detaljer, dra = dimma).
4. **Agir helsida:** närvaro, samtal, Styrning och logg.
5. **Energi och Säkerhet:** dygnsband och säkerhetsöversikt, `Bekrafta` som ark.
6. **Finish:** välkomstflöde, tvåspaltslayout på surfplatta/dator, tillgänglighetsgenomgång och fallback utan glas.

Efter varje steg körs `tsc`, `npm run -s test:unit`, `vite build --mode staging`, e2e (`agir-2.0`, `smoke`) mot en lokal förhandsvisning och skärmbilder. Staging-sviterna för R1 kräver hubb och mock-HA och körs inte här.

## 7. Genomfört (gren `claude/exciting-hamilton-onhtmp`)

| Commit | Innehåll |
|---|---|
| Analys | Det här dokumentet |
| Atmosfär 1 | Tokens (`atmos.css`), `state/atmosfar.ts` + tester, `Yta`, `Tal`, `Status`, `Ark`, `AgirOrb`, bakgrundslagret |
| Atmosfär 2 | Hem · Rum · Agir · Energi · Mer, Agir-arket, `useSamtal`, `narvaro.ts` + tester, Styrning i Agir |
| Atmosfär 3 | Nya rumsfoton (`assets/rum/KALLOR.md`), delade övergångar, gestspråket `useHall` |
| Atmosfär 4–5 | Energi (uppmätt/uppskattat som band), Säkerhet (statuskort, larmlägen), Bekräfta som ark |
| Atmosfär 6 | Välkomstflödet där huset vaknar, Agir dockad till höger på breda skärmar, fokus och träffytor |

**Tester efter varje steg:** `tsc` utan fel, enhetstester 35/35 (`atmosfar`, `narvaro` nya), staging-build,
e2e `agir-2.0` (alla OK) och `smoke` (30 sidor, 339 knapptryck, inga fel). Inga testselektorer behövde ändras.
Inte körda här: staging-sviterna `r1-ui` och `r1-lock-ui` (kräver hubb och mock-HA). Bekräfta-dialogen
ändrades bara i CSS, men den bör ändå köras där före sammanslagning.

**Kvar att ta ställning till:**
- Fotona är 1024 px breda. De kan skalas upp till 2048 px (kostar krediter) om de ska användas på surfplatta i helskärm.
- `styles.css` innehåller fortfarande äldre lager för de äldre temana (Sand, Fönster, Skog, Kväll). De kan rensas när de temana tas bort.
