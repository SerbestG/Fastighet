# Agir Home – redesign 3 (Gryning och Skymning)

Detta är en visuell omarbetning av appen. Inspirationsbilderna är riktningen: stora fotografier av hem, glas, mjuka gradienter och en svävande meny.

Endast frontend har ändrats. Följande är orört:

- API:er och Supabase-kopplingar
- behörigheter
- enhetsstyrning
- lås- och larmlogik

Inga deployer och inga migrationer har gjorts.

## 1. Granskning av nuläget

- **Router och skärmar:**
  - Appen har en egen router (`src/router.ts`) och ett 30-tal skärmar i `src/screens`.
  - Flikraden visades bara på Hem och Mer, med två flikar.
- **Designsystem:**
  - All stil ligger i `src/styles.css`, cirka 1 130 rader i flera lager.
  - Teman sätts med `data-tema` på `html` och CSS-variabler.
- **Enhetsläget kommer från `useApp` (`src/state/store.ts`):**
  - Lås visas aldrig optimistiskt (`lasLage`/`lasVisning`).
  - Lampor och andra riktiga enheter uppdateras optimistiskt.
  - Det bekräftade läget finns i `s.moln[id]` (`requested`, `confirmed`).
- **Säkerhetsflöden:**
  - Upplåsning och avlarmning går genom `setDevice` → `kritiskEnhet`.
  - Bekräftelsedialogen är `Bekrafta`.
  - Inget av detta har ändrats.

## 2. Plan och genomförande

### 2.1 Startsidan (`src/screens/Hem.tsx`)

- **Hälsningen** högst upp har profil (till Konto), mikrofon (till Agir) och notiser (till Händelser). Klockan får en prick när något är brådskande.
- **Sammanfattningen** står i en mening, till exempel "3 lampor lyser.", "Huset är larmat." eller "Något behöver dig.". Inomhustemperaturen står direkt under.
- **Rummen** har en horisontell flikrad.
- **Det valda rummet visas som ett stort bildkort:**
  - Fotot följer ljuset.
  - Kortet visar antal enheter, tända lampor och temperatur.
  - En vippa tänder och släcker rummet.
  - Pilen öppnar rummet.
- **Kontrollkort** finns för ytterdörr, larm och belysning, med samma åtgärder och etiketter som tidigare.
- **Scenerna** ligger längre ned, med en länk till att ändra dem.
- **Hushållskortet** visar bara riktiga medlemmar från molnet, inga demopersoner.

### 2.2 Rumsvyn (`src/screens/Rum.tsx`)

- **Fotot:** stort och rundat, med glasknappar för tillbaka och eget foto.
- **Klimat:** visas bara som värden från rummets riktiga enheter: inne nu, mål, fönster och vatten.
- **Belysning:**
  - Lamporna visas som kort, plus kortet "Alla" när rummet har flera lampor.
  - Ett tryck på ett kort väljer lampan, och vippan tänder eller släcker den.
  - Det valda kortet blir lila.
  - Under korten styr ett stort kapselreglage den valda lampan eller alla lampor, tillsammans med färgton och fler inställningar.
- **Enheter:** värme, persienner och uttag har egna kort.
- **Scener och schema för rummet:**
  - Här visas scener som styr rummets enheter.
  - Här visas också scheman som riktar sig mot dem.
  - En länk går till Styrning.

### 2.3 Enhetskort

Kort i glas med stora värden, en vippa uppe till höger och inga onödiga ramar. När appen har bett en riktig enhet om något som inte är bekräftat står det "Väntar…" eller "Väntar på bekräftelse". Det begärda läget visas inte som enhetens läge. Hjälpfunktionen finns i `src/state/visning.ts` och påverkar bara visningen.

### 2.4 Scener

Scenerna visas som glaschips på Hem och i varje rum. Det aktiva valet är fyllt.

### 2.5 Bottennavigation (`src/components/TabBar.tsx`)

- **Menyn:** en svävande kapsel med fyra flikar: Hem, Rum, Styrning och Mer.
- **Vald flik:** visar sitt namn.
- **Rum:** en ny skärm, `Rummen`, med alla rum som bildkort.
- **Styrning:** den tidigare skärmen Automation.

### 2.6 Onboarding (`src/screens/Flows.tsx`)

- **Toppen:** ett rumsfoto med glasetiketter i stället för den mörka 3D-planen.
- **Etiketterna:** beskriver vad appen gör. De visar inte påhittade värden.
- **Knappen "Kom igång":** en kapsel med en pil.

### 2.7 Teman (`src/theme.ts`, `src/design.css`)

- **Gryning (ljust):**
  - Bakgrunden är varm lavendel och off-white med en mjuk gradient.
  - Texten är mörk och korten är ljust glas.
- **Skymning (mörkt):**
  - Bakgrunden är djup lila, nästan svart.
  - Texten är ljus och korten har en subtil kontrast mot bakgrunden.
- **Gemensamt:**
  - Båda temana har samma layout och hierarki.
  - Auto väljer Gryning på dagen och Skymning på kvällen.
  - De äldre temana går fortfarande att välja.
- **Större skärmar:** från 720 px blir kolumnen bredare (560 px) och lampkorten visas i tre kolumner.

## 3. Ändrade filer

| Fil | Ändring |
| --- | --- |
| `agir-home/src/design.css` | Ny fil: temana och de nya komponenterna |
| `agir-home/src/main.tsx` | Laddar `design.css` |
| `agir-home/src/theme.ts`, `src/state/store.ts` (bara typen `tema`) | Temana Gryning och Skymning, och Auto som växlar mellan dem |
| `agir-home/src/components/TabBar.tsx` | Kapseln med fyra flikar |
| `agir-home/src/App.tsx` | Ny route `/rummen`, och flikraden på fyra skärmar |
| `agir-home/src/screens/Hem.tsx` | Ny startsida |
| `agir-home/src/screens/Rum.tsx` | Ny rumsvy och den nya skärmen `Rummen` |
| `agir-home/src/state/visning.ts` | Ny fil: visar "väntar" för obekräftade kommandon, bara visning |
| `agir-home/src/screens/Flows.tsx` | Ny välkomstskärm |
| `agir-home/src/screens/Meny.tsx`, `Styrning.tsx`, `Lists.tsx` | Styrning är nu en flik, nya tillbaka-etiketter och ikoner |

## 4. Bevarade krav

- **Testernas selektorer:** knapparnas etiketter för dörr och larm (`Ytterdörren …`, `Larmet …`), bekräftelsedialogen, `.toast`, välkomstflödet (`Förnamn`, `knapp-stor`) och `/konto` är oförändrade.
- **Lås:** `tryckLas`, `lasVisning`, `kritiskEnhet`, `setAlarm` och `setDevice` är oförändrade.
- **Data:** inga nya enheter, temperaturer eller statusvärden har lagts till. Allt som visas kommer från den befintliga datamodellen.

## 5. Tester

| Kontroll | Resultat |
| --- | --- |
| Typecheck (`tsc --noEmit`) | OK |
| Build (`vite build --mode staging`) | OK |
| Enhetstester (`npm run test:unit`) | 28 av 28 |
| `tests/e2e/agir-2.0.cjs`: scener, energi, Agir Wall, upplåsning och avlarmning med bekräftelse, Agir | Alla kontroller OK |
| `tests/e2e/smoke.cjs`: alla 30 sidor och alla knappar | 30 sidor, 339 knapptryck, inga fel |
| Lokal kontroll av selektorer: välkomst, dörr, larm, flikar, rumskort, konto | 9 av 9 |

Testerna för R1 mot staging (`tests/staging/r1-ui.cjs` och `r1-lock-ui.cjs`) kräver hubben och en mock av Home Assistant. De har inte körts om för den här ändringen. Låsets och larmets logik och etiketter är oförändrade.
