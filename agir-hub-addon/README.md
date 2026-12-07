# Agir Home – tillägg för Home Assistant

Lägg till det här förrådet i Home Assistant: **Inställningar → Tillägg → Tilläggsbutik → ⋮ → Förråd** och klistra in
`https://github.com/serbestg/fastighet#claude/exciting-hamilton-onhtmp`. Installera sedan **Agir Hub**.

Delen efter `#` är grenen där tillägget finns. När arbetet förts över till standardgrenen räcker `https://github.com/serbestg/fastighet`.
`repository.yaml` ligger i förrådets rot, som Home Assistant kräver.
Filen `agir_hub/agir-hub.mjs` byggs från `agir-home/hub/main.ts` med `npm run hub` i `agir-home`.
