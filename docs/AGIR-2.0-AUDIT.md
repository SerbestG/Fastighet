# Agir Home 2.0 – granskning, arkitektur och testrapport

Datum: 2026-12-07. Gäller appen `agir-home`, hubben `agir-home/hub`, Home Assistant-tillägget `agir-hub-addon`, webbplatsen `agir-web` och Supabase-projektet (eu-north-1).

## 1. Granskning: vad som finns

| Del | Var | Läge |
|---|---|---|
| App (PWA) | `agir-home/src` – React 18, TypeScript, Vite | 31 skärmar, egen router, en central store (`state/store.ts`, `useSyncExternalStore`) |
| Enhetslager | `src/devices` – `DeviceAdapter` med Mock, Home Assistant och Hybrid | 14 enhetstyper: ljus, LED, värme, lås, persienn, kamera, läckage, fönster, media, laddbox, relä, plugg, rörelse, knapp |
| Moln | `src/cloud` + Supabase | Hushåll, medlemmar med behörigheter, delat läge (`household_state`), enhetsläge (`device_state`), kommandon (`device_commands`), historik (`device_history`), närvaro, logg, dörrkoder, kamerahändelser, abonnemang |
| Edge functions | `agir-push`, `agir-hub`, `agir-turn` | Push, hubbens kontakt med molnet, TURN för kamera |
| Agir Hub | `hub/main.ts` → `agir-hub.mjs` | Kör scheman, automationer, smart laddning, eko-värme, autolås och larm dygnet runt mot Home Assistant |
| Agir (assistent) | `src/agir/intents.ts`, `smart.ts`, `insights.ts` | Regelbaserad svenska, körs lokalt; hemma/borta, vanor, varningar |
| Energi | `state/derived.ts`, `live/index.ts`, `screens/PlanScreens.tsx` | Spotpris per timme (elprisetjustnu.se), billigaste fönster, effekt per enhet |
| Webbplats | `agir-web` | Statisk sida, prisräknare, bokning till `leads` |

### Fynd

1. **Energi: förbrukningen var en formel, inte en mätning.** `kwhToday` räknade `0,65 × timmar + effekt × 0,25`. Den visades som "uppskattat", men siffran byggde inte på något som hänt. *Åtgärdat* – se 3.2.
2. **Energi: uppmätt och uppskattat blandades.** Enheter som rapporterar effekt (pluggar via Home Assistant) räknades ihop med typvärden utan märkning. *Åtgärdat.*
3. **Ingen period-statistik** (vecka, månad, år). *Åtgärdat* med energiloggen.
4. **Scener: fyra av åtta.** Hemma, Borta, Natt och Film fanns. Morgon och Middag fanns bara som ljusscener för automationer; Avkoppling och Semester saknades. *Åtgärdat.*
5. **Agir: kritiska åtgärder gjordes utan bekräftelse.** "Lås upp dörren" och "stäng av larmet" utfördes direkt. *Åtgärdat* – Agir frågar först.
6. **Agir: ett kommando per mening.** "Tänd i köket och lås dörren" gjorde bara det ena. *Åtgärdat.*
7. **Ingen väggskärm.** *Åtgärdat* – Agir Wall på `/vagg`.
8. **Elektrikerkod**: migreringen `elektrikerkod` är inte körd i Supabase (verktyget frågade och avbröts). Kvar – kräver ditt ja.
9. **Tester ligger utanför förrådet.** Webbläsartesterna (Playwright) finns i sessionens arbetskatalog, inte i `agir-home`. Enhetstesterna finns i förrådet. Kvar (uppgift: tester i förrådet + GitHub Actions).
10. **Bygget varnar för en stor JS-fil** (> 500 kB). Fungerar, men koddelning per skärm skulle ge snabbare start. Kvar.

Inga döda knappar hittades: röktestet trycker på varje synlig knapp på alla 30 sidor.

## 2. Arkitektur: motorerna

Inga nya parallella system byggdes. Varje motor är en avgränsad modul ovanpå de befintliga delarna.

```
            UI (screens/, components/)
               │  useApp()  useEnergiLogg()
 ┌─────────────┼───────────────────────────────────────────┐
 │ Intelligence│ agir/intents.ts  agir/dela.ts  agir/smart.ts│
 │ Automation  │ state/store.ts (scheman, automationer, scener)│
 │ Energy      │ energy/engine.ts  energy/logg.ts  derived.ts │
 │ Analytics   │ agir/insights.ts  energy.insikter()          │
 └─────────────┼───────────────────────────────────────────┘
               │  setDevice / setMany / setAlarm  (behörighet: can())
       Device Control: devices/ (DeviceAdapter)
               │
   Integration: Home Assistant · Agir Hub · Supabase (moln, push, historik)
```

- **Device Control** – `DeviceAdapter` är enda vägen till enheter. Alla kommandon går genom `setDevice`/`setMany`, som kontrollerar behörigheten (`can()`), loggar händelsen och skickar till molnet.
- **Automation** – scheman, automationer och scener i storen; samma scener körs av hubben (`hub/main.ts` importerar `home/scenes.ts`).
- **Energy** – ny modul `src/energy`. Ren motor utan webbläsare (`engine.ts`) så att hubben kan använda den senare.
- **Intelligence** – Agir tolkar i telefonen. Kommandon går genom samma behörighetskontroll som knapparna; nekade åtgärder sägs högt.
- **Integration** – `EnergiKallaAdapter` är gränssnittet för solceller, batteri, elmätare, laddbox och nätavgift. Inget av det visas förrän en riktig källa är ansluten.

## 3. Vad som byggts i 2.0

### 3.1 Agir Control
- **Åtta scener**: Hemma, Borta, Natt, Film, Morgon, Middag, Avkoppling, Semester. Semester = Borta + golvvärmen i sparläge + närvarosimulering. Egna scener fungerar som förut.
- **Agir Wall** (`/vagg`, Mer → Automation → Agir Wall): klocka, inne/ute, effekt, elpris, lås, larm, ljus, alla scener och rummen. Håller skärmen tänd där webbläsaren tillåter det (Wake Lock) och säger till när den inte kan.
- Enhetsbladet visar fortfarande bara de reglage enhetstypen har.

### 3.2 Agir Energy
- **Energiloggen** räknar husets effekt varje minut medan Agir följer huset, uppdelat i *uppmätt* (enheten rapporterar själv) och *uppskattat* (typvärden).
- **Luckor fylls inte i.** Var appen stängd mer än 5 minuter räknas inget för den tiden; täckningsgraden visas ("Agir har följt huset 38 % av perioden").
- **Idag, 7 dagar, 30 dagar, 12 månader** med staplar, kWh och kronor. Kostnaden märks "ca" om den bygger på ett typiskt prisdygn i stället för spotpris.
- **Insikter** visas först efter tre dygn med minst 12 timmars data: dyraste timmen, snittpris, i går jämfört med ett vanligt dygn.
- "Drar mest nu" märker varje rad "uppmätt" eller "ca".

### 3.3 Agir Intelligence
- **Flera kommandon** i en mening ("släck allt, lås dörren och larma"). Delas bara när varje del har ett verb, så "tänd i köket och sovrummet" förblir ett kommando.
- **Bekräftelse** före upplåsning och avlarmning, med knapparna *Lås upp* / *Larma av* och *Avbryt*. Bekräftelsen kontrolleras mot behörigheterna igen.
- Nya scener nås med röst: "middag", "god morgon", "koppla av", "vi åker på semester".
- "Hur mycket har vi sparat?" svarar med verklig logg, eller säger ärligt att data saknas.

### 3.4 Webbplatsen
- Förstasidan (ljus, arkitektonisk) med de interaktiva delarna från filmsidan: huset tänds när man scrollar, "Prova själv: tänd rummen", "Sista personen går" och dag/tid i bokningen. `/film` leder till förstasidan.

## 4. Testrapport

| Test | Vad | Resultat |
|---|---|---|
| `npm run test:unit` | 17 enhetstester: Agirs regler, energimotorn (mätning, luckor, perioder, städning, insikter), delning av kommandon | 17/17 |
| `tsc --noEmit` + `vite build` | Typer och bygge | OK |
| t40 (ny) | 8 scener, Semester, energiflikar, ärlig tom-text, väggskärmen (scen, rum, stäng), Agir: bekräfta/avbryt, två kommandon, blandat med bekräftelse, nya scener, energi utan påhittade siffror | 28/28 |
| t9 | Hela appen: onboarding, Hem, Agir (11 frågor), 3D, säkerhetskopia | 27/27 (uppdaterad för bekräftelsen) |
| t14 | Säkerhetskopia och återläsning | 6/6 |
| t34 | Förenklad navigering, mikrofon, Automation | OK |
| Röktest | Alla 30 sidor, varje synlig knapp, konsolfel | 30 sidor, 321 knapptryck, inga fel |
| Webbplatsen (tmix) | Dator och mobil: scrollhuset, rummen, scenerna, Alla har gått, bokning med dag/tid (leads mockad), ingen sidled-scroll | 28/28 |

## 5. Kvar att göra

- **Elektrikerkoden**: kör migreringen `elektrikerkod` i Supabase (kräver ditt ja) och bygg "Bjud in elektriker" under Hushållet.
- **Energiloggen per hushåll**: i dag räknar varje telefon själv medan appen är öppen. När Agir Hub kör bör hubben räkna dygnet runt och spara i molnet, så att alla i hushållet ser samma siffror utan luckor.
- **Tester i förrådet** och GitHub Actions.
- **Koddelning** för snabbare start.
- **Bilder från Higgsfield** för rummen: de befintliga rumsbilderna används. Nya bilder genereras när du vill (ca 0,75 krediter per bild).
- **Admin för kamerabevakning**: i dag sätts `kamera_aktiv = false` manuellt i Supabase.

## 6. Beroenden av hårdvara och integrationer

| Funktion | Kräver |
|---|---|
| Uppmätt effekt | Pluggar, reläer eller laddbox som rapporterar effekt via Home Assistant |
| Hela husets förbrukning | Elmätare med P1/HAN-port eller mätare i elcentralen (inte ansluten) |
| Solceller, batteri | Växelriktare med lokal API (gränssnitt finns, ingen källa ansluten) |
| Dygnet-runt-automationer | Agir Hub på Home Assistant |
| Väggskärm som alltid är på | Surfplatta med Chrome/Edge (Wake Lock) eller avstängd skärmsläckare |
| Larmcentral och väktare | Kamerabevakningen, 349 kr/mån |

## 7. Kända begränsningar

- Agir tolkar med regler, inte en språkmodell. Ovanliga formuleringar förstås inte; Agir säger då vad den kan.
- Energiloggen sparas i telefonen. Byter man telefon börjar loggen om.
- Insikter kräver minst tre dygn med data.
- Demo-läget har låtsasenheter. Deras effekt räknas alltid som uppskattad.
