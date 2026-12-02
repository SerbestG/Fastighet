# Agir Hub

Agir Hub kör Agir Home dygnet runt, även när ingen telefon har appen öppen:
scheman och mjuk väckning, automationer (tid, solnedgång, billig el, läcka, dörr), smart laddning,
Eko-värme efter elpriset, autolåsning efter två minuter och larmnotiser till hela hushållet.
Allt den gör syns under Händelser i appen.

## Så här kommer du igång

1. Koppla Home Assistant i appen under **Inställningar → Home Assistant** och välj vilka enheter som ska med.
2. Öppna **Konto → Agir Hub dygnet runt** i appen och tryck **Visa hubbnyckel**.
3. Klistra in hubbnyckeln i fältet **hub_token** här och starta tillägget.

Tillägget når Home Assistant direkt, så du behöver ingen egen nyckel. Vilka enheter som är kopplade hämtas från appen.
Vill du styra det själv kan du klistra in en egen karta i **map**, t.ex. `{"l1":"light.vardagsrum"}`.

## Bra att veta

- I appen står det "Agir Hub kör hushållets automationer" när tillägget är igång.
- Stoppas tillägget tar telefonerna över automationerna igen. Har det tystnat i 15 minuter gör de det av sig själva.
