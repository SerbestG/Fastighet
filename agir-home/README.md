# Agir Home

Styr hela hemmet från telefonen: ljus, golvvärme, lås, larm, persienner, laddbox, kameror och läckagevakter. Installerbar webbapp (PWA), byggd mobil först.

## Kom igång

```bash
cd agir-home
npm install
npm run dev
```

## Lägg ut på Vercel

1. Nytt projekt i Vercel → välj repot.
2. **Root Directory:** `agir-home` (resten läses från `vercel.json`).
3. Varje push till grenen byggs automatiskt.

Öppna adressen i Safari på iPhone → Dela → **Lägg till på hemskärmen**. På Android: menyn → **Installera app**. Håll inne ikonen för genvägarna Godnatt, Jag går nu och Fråga Agir.

## Sortimentet

Allt Plejd har, i Agir-tappning (Matter över Thread, så kunden kan blanda märken):

| Agir | Motsvarar hos Plejd | Bättre i Agir |
|---|---|---|
| Dosdimmer D1, Krondimmer D2 | DIM-01, DIM-02 | Dygnsrytm, timer, Agir släcker det som glömts |
| Relä R1, R2 2-pol | REL-01-2P, REL-02 | Timer (fläkten av om 15 min), Agir säger till när något står på i onödan |
| LED-driver L10, L75, LED-list | LED-10, LED-75, LST-01 | Ställbar färgton och dygnsrytm |
| DALI-brygga | DAL-01 | |
| Jalusi J1 | JAL-01 | |
| Termostat T1 | TRM-01 | Följer elpriset |
| Plugg P1, P2 dimmer | SPR-01, SPD-01 | Mäter effekt, "kaffebryggaren har stått på i 45 min" |
| Rörelsevakt M1 | WMS-01 | Tänder bara när det är mörkt, nattljus 23–06, släcker bara det den själv tände |
| Knapp K1, Vrid V1, Knappingång W1 | WPH-01, WRT-01, WIN-01 | Välj vad knappen gör direkt i appen |
| Downlight, Plafond, Vägglampa | DWN, CCL, OUT | |
| Agir Hub | GWY-01, EXT-01, BAT-01 | Thread-nätet förstärks av varje nätansluten enhet, batteribackup i hubben |

## Struktur

```
src/
  devices/      Enhetslagret. UI:t pratar bara med DeviceAdapter.
    types.ts            gränssnittet (DeviceAdapter, DeviceState)
    mockAdapter.ts      låtsasenheter, sparas i telefonen
    homeAssistantAdapter.ts  REST + WebSocket mot Home Assistant
    index.ts            väljer källa
  home/         Planlösningen (rum, fönster, enheternas placering) och scener
  state/        App-tillstånd och härledda värden (effekt, temperatur, elpris)
  agir/         Agirs förslag (insights) och kommandotolken (intents)
  components/   3D-huset, dragreglaget, pills, korten
  screens/      De 14 skärmarna
```


## Koppla in Home Assistant

Direkt i appen: **Inställningar → Home Assistant**. Skriv in adressen (till exempel Home Assistant Cloud) och en long-lived access token, välj vilka enheter som ska kopplas och i vilket rum. Kopplade enheter blir riktiga, resten av huset fortsätter som demo. Nyckeln sparas bara i telefonen.

Home Assistant måste tillåta appens adress i `configuration.yaml`:

```yaml
http:
  cors_allowed_origins:
    - https://din-agir-adress.vercel.app
```

Alternativt via miljövariabler i Vercel (`VITE_DEVICE_SOURCE=ha`, `VITE_HA_URL`, `VITE_HA_TOKEN`) och `ENTITY_MAP` i `src/devices/homeAssistantAdapter.ts`. En token i en webbapp syns för den som har appen – okej för ett eget hem, inte för kunder. Agir Hub får en egen adapter med samma gränssnitt, där inloggningen sköts av hubben.

## Agir-molnet (konton, hushåll, push)

Supabase-projektet **agir-home** (eu-north-1, Stockholm). Appen fungerar som förut utan konto; med konto delar alla i hushållet samma inställningar.

- **Tabeller:** `households`, `household_members`, `household_state` (delade inställningar som JSON), `room_photos`, `push_subscriptions`, `alerts`, `household_hub_tokens`. Radnivåsäkerhet: man ser bara sitt eget hushåll.
- **Funktioner (RPC):** `create_household`, `join_household(kod)`, `new_invite_code`.
- **Delas i hushållet:** scener, scheman, knappar, automationer, ort, elområde, komfort, extra enheter, rörelse- och knappinställningar, närvarosimulering och egna rumsfoton. **Personligt:** tema, namn, händelser.
- **Synk:** realtid via Supabase Realtime. Den senaste ändringen vinner; ändringar gjorda medan appen startar skickas upp när synken är klar.
- **Push:** edge-funktionen `agir-push` skickar Web Push till hushållets telefoner. VAPID-nycklarna skapas av funktionen och ligger i `private.config`.
  - `GET /functions/v1/agir-push` ger den publika nyckeln.
  - `POST` med inloggad användare: `{ household_id, kind, title, body, url? }`.
  - `POST` från huset med headern `x-agir-hub: <hubbnyckel>` (visas för ägaren under Konto).

### Inställningar som görs i Supabase-panelen

1. **Authentication → URL Configuration:** sätt *Site URL* till appens adress på Vercel och lägg samma adress under *Redirect URLs*. Annars hamnar bekräftelselänken i mejlet fel.
2. **Authentication → SMTP:** Supabases inbyggda e-post skickar bara ett fåtal mejl per timme. Koppla in egen SMTP (t.ex. Resend) innan kunder bjuds in.

### Home Assistant: varning när läckagevakten larmar

```yaml
rest_command:
  agir_larm:
    url: "https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1/agir-push"
    method: POST
    headers:
      x-agir-hub: "<hubbnyckel från Konto>"
      content-type: application/json
    payload: '{"kind": "{{ kind }}", "title": "{{ title }}", "body": "{{ body }}"}'

automation:
  - alias: Agir – vattenläcka
    trigger: { platform: state, entity_id: binary_sensor.lackagevakt_badrum, to: "on" }
    action:
      - service: rest_command.agir_larm
        data: { kind: lacka, title: "Vattenläcka i badrummet", body: "Läckagevakten larmar." }
```
