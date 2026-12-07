# Agir Home 2.0 — Energy Architecture (Phase 02)

Status: **proposal for review**.

## 1. Today

The energy engine is built and tested (`src/energy/engine.ts`, 6 unit tests):
- pure functions `sampla`, `sammanfatta` and `insikter`;
- hour buckets kept 48 h, day buckets kept 400 days;
- gaps over 5 min are not filled, and coverage is shown;
- measured and estimated kWh are kept apart;
- cost is marked as estimated when the price was not spot.

Limits:
- the log lives in each phone's `localStorage`, so history differs per phone and is only collected while the app is open (System G7);
- "measured" means *device-reported power* (plugs, relays, chargers via HA);
- there is no whole-home meter, solar, battery or grid tariff;
- the spot price comes from elprisetjustnu.se per price area, with `PRICE_CURVE` as an estimated fallback.

## 2. Principles (unchanged, now enforced by the schema)

1. **No invented numbers.** A value exists only if it was measured or derived by a documented method from measured inputs.
2. **Three kinds of number are never summed without labels:**
   - **measured**: reported by a meter or device;
   - **estimated**: typical load × state, or room base load;
   - **recommended / forecast**: what could happen.
3. **Every value carries** a timestamp, a unit, a source id, a quality level and a method.
4. **Coverage is reported** for every aggregate. Gaps stay gaps.

## 3. Data model

```mermaid
flowchart LR
  subgraph Sources
    D[Device power<br/>plug/relay/charger]
    M[Whole-home meter<br/>P1/HAN]
    S[Solar inverter]
    B[Home battery]
    EV[EV charger session]
    EST[Estimator<br/>state × typical W + room base]
  end
  Sources --> HUB[Agir Hub sampler<br/>60 s]
  HUB --> RAW[(energy_measurements<br/>raw, 30 d)]
  RAW --> AGG[Hourly rollup<br/>hub + SQL]
  PR[(energy_prices<br/>spot per area)] --> AGG
  TA[(energy_tariffs)] --> COST[Cost model]
  AGG --> HR[(energy_hourly)]
  HR --> COST
  HR --> API[energy_summary / energy_live]
  HR --> OPT[Optimiser → ai_recommendations]
```

### 3.1 Measurement record

| Field | Meaning | Example |
|---|---|---|
| `source_id` | Stable id of what was measured | `p1-tvattmaskin`, `meter:main`, `solar:inv1`, `home:estimate` |
| `metric` | What | `power_w`, `energy_wh`, `import_wh`, `export_wh`, `soc_pct` |
| `value` + `unit` | Number and unit | `820`, `W` |
| `measured_at` | Source timestamp (UTC) | |
| `quality` | `measured` / `estimated` / `calculated` / `forecast` | |
| `method` | How | `device_report`, `p1_port`, `typical_load`, `integration`, `difference` |
| `interval_s` | For energy values: the length of the interval covered | `60` |

`calculated` is used for values derived **only from measured inputs**, for example *unmeasured remainder = meter total − sum of measured devices*. It is shown as "beräknat", distinct from "uppskattat".

### 3.2 Hourly aggregate

`energy_hourly(household, hour, source_id)`:
- `kwh_measured`, `kwh_estimated`, `kwh_export`;
- `coverage_s`;
- `price_sek_kwh` + `price_quality`;
- `cost_sek`.

The source id `home` holds the whole-home rollup. The existing `Sammanfattning` shape (`kwh`, `uppmatt`, `uppskattat`, `kr`, `krSpot`, `tackning`, `staplar`) is computed from this table by `energy_summary()`, so the current UI (`Forbrukning` in `PlanScreens.tsx`) works unchanged.

### 3.3 Whole-home precedence

When a whole-home meter exists, its value **is** the total. Device-level measured values become a breakdown, and the remainder is `calculated`. Estimates are then used only for the per-device breakdown, never for the total.

| Available | Total shown as | Breakdown |
|---|---|---|
| Meter | measured (meter) | measured devices + calculated remainder ("övrigt") |
| No meter, some measuring devices | measured part + estimated part, **shown separately** (today's behaviour) | as today |
| Nothing measuring | estimated only, labelled "uppskattat" | estimated per room |

## 4. Ingestion

| Source | Path | Rate | Quality |
|---|---|---|---|
| Device power (plugs, relays, chargers) | HA state → hub | on change + every 60 s | measured |
| Device energy counters | HA `energy` sensors → hub | every 5 min | measured (deltas computed by the hub; counter resets detected) |
| P1/HAN meter | HA DSMR/HAN integration → hub | 10 s native, sampled to 60 s | measured |
| Solar / battery | HA inverter integration → hub | 60 s | measured |
| EV session | Charger integration → hub | on session end + 60 s while charging | measured |
| Estimator | Hub, from device state × catalogue typical W + `rooms.base_load_w` | 60 s | estimated |
| Spot prices | Edge function (daily 13:30 CET for tomorrow, plus hourly retry) → `energy_prices` | daily | spot |
| Typical price curve | `PRICE_CURVE` constant, only when no spot price exists | — | typical (cost marked "ca") |

The hub reuses `engine.ts` unchanged for the gap rule: a sample after more than 5 minutes of silence starts a new segment. The hub queues measurements locally when offline (Event doc §5) and uploads them later with their original timestamps, so **hub-offline gaps are filled with real data afterwards**. This is not interpolation. Gaps where the hub itself was off remain gaps.

Phones stop being a source of record once a hub is present. Without a hub, the phone sampler remains (today's behaviour) and uploads its samples as `quality: estimated|measured, method: phone_sampler`, so a household without a hub still gets shared history.

### Decision EN-01 — Store raw for 30 days, hourly forever

| | |
|---|---|
| **Proposed** | `energy_measurements` (raw, 60 s, 30-day retention) + `energy_hourly` (kept). Days, months and years are SQL views over hours. |
| **Existing** | Per-phone buckets of 48 h of hours and 400 days of days. |
| **Reason** | Hourly matches Swedish spot price resolution and the grid power tariffs that are billed per hour. Raw data supports debugging and the quarter-hour pricing transition. |
| **Dependencies** | Hub ≥ v2; a scheduled prune job (approval needed, since it deletes rows). |
| **Trade-offs** | About 1.5k rows per source per day; at 10 sources that is ~450k rows/month/household for 30 days. This is fine for Postgres at current scale. Monthly partitioning by `measured_at` is added once there are more than 200 households. |
| **Migration** | Additive. Existing phone logs can be uploaded once, as `quality = estimated|measured, method = phone_backfill` with the original coverage. This is optional and needs the owner's choice. |

### Decision EN-02 — Prepare for 15-minute prices

| | |
|---|---|
| **Proposed** | `energy_prices` stores `starts_at` / `ends_at` (not "hour"), so 15-minute day-ahead prices fit without a schema change. Cost is computed per price interval inside the hourly rollup. |
| **Existing** | Hourly price arrays. |
| **Reason** | The Nordic day-ahead market is moving to 15-minute resolution, and the price API may follow. |
| **Dependencies** | Price fetcher. |
| **Trade-offs** | A slightly more complex rollup. |
| **Migration** | None. |

## 5. Cost and tariffs

```
cost(hour) = Σ_interval  kWh(interval) × (spot + spot_markup + grid_energy(time-of-use) + energy_tax) × (1 + VAT)
           + grid_power_charge(month peak kW, if applicable)  — attributed monthly, not hourly
           + fixed_monthly / days_in_month                     — shown separately
```

- Today's cost shows **spot only**, labelled as such (`krSpot`). Full cost is shown only after the owner has entered the tariff components (`energy_tariffs`, from the grid operator's price list). Until then the UI says "spotpris, exkl. nät och skatt".
- Tariff entries carry `source: user | grid_operator_api` and validity dates. Agir never guesses a grid operator's tariff.
- Export (solar): `feed_in` tariff × `kwh_export`, shown as income, separately.

## 6. Analytics and optimisation

| Feature | Input | Output | Labelled |
|---|---|---|---|
| Period summaries (day, week, 30 days, 12 months) | `energy_hourly` | kWh, cost, coverage, bars | measured / estimated split |
| Insights (existing `insikter()`) | ≥ 3 days with ≥ 12 h coverage | peak hour, average price paid, yesterday vs normal | from data |
| Device ranking | measured device sources | "Drar mest nu" | uppmätt / ca (existing) |
| Load shifting | price curve + flexible loads (EV, water heater, heating eco) | `ai_recommendations` with an estimated saving range | **estimate** |
| Smart charging (existing behaviour) | price + departure time | system automation | executed, logged |
| Eco heating on price peaks (existing) | price percentile + manual override window | system automation | executed, logged |
| Power peak limiting (new, needs a meter) | live import W vs a fuse/tariff limit | pause EV / lower heat, by priority | executed, logged |
| Solar self-consumption (new) | export W | start flexible loads | executed, logged |
| Battery dispatch (later) | price + SoC + forecast | owner-approved strategy only | forecast |

**Optimisation safety.** The optimiser produces **automations** (system automations, visible and switchable) or **recommendations**. It never issues unlogged commands. Comfort limits are always respected: a minimum room temperature (default 18 °C) and the EV departure time and minimum charge.

## 7. Solar, battery, EV

- Modelled as sources with the `solar`, `battery_storage` and `ev_charger` capabilities (Device doc §2.2).
- Sign convention, kept from `EnergiKallaAdapter`: **positive W = consumption / import, negative = production / export**. It is documented once in the shared package and enforced at ingestion.
- None of this is shown in the UI until a real source is connected (existing rule in the audit).

## 8. Edge cases

| Case | Handling |
|---|---|
| DST change (23/25-hour days) | Hours keyed in UTC; day boundaries computed in `households.timezone` |
| Counter reset / meter swap | A negative delta → new segment, logged as a `system` event |
| A device reporting both power and energy | Energy counter preferred for kWh; power used for live view |
| Clock skew on the hub | Samples with `measured_at` more than 2 min in the future are rejected; the hub NTP status is reported in the heartbeat |
| Price missing for an hour | Cost for that hour uses the typical curve and the period is marked `krSpot = false` (existing) |
