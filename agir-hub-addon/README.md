# Agir Home – tillägg för Home Assistant

Lägg till det här förrådet i Home Assistant: **Inställningar → Tillägg → Tilläggsbutik → ⋮ → Förråd** och klistra in
`https://github.com/serbestg/fastighet`. Installera sedan **Agir Hub**.

Förrådet måste vara publikt för att Home Assistant ska kunna hämta det.
Filen `agir_hub/agir-hub.mjs` byggs från `agir-home/hub/main.ts` med `npm run hub` i `agir-home`.
