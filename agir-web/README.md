# Agir Home – webbplatsen

En statisk sida: `index.html`, `styles.css`, `main.js` och bilder i `img/`. Ingen byggprocess.

- **Lokalt:** `python3 -m http.server` i den här mappen.
- **Vercel:** nytt projekt från samma repo, *Root Directory* `agir-web`, *Framework* Other, inget byggkommando.
- **Förfrågningar om hembesök** sparas i Supabase-projektet *agir-home*, tabellen `leads`. Besökare kan bara skicka in. Läs dem i Supabase-panelen under Table Editor → leads.
- **Förhandsvisning i en fil:** `python3 bygg-forhandsvisning.py ut.html`.

Bilderna på huset, produkten och elektrikern är genererade. Rumsbilderna är Djurhuden 8 som i appen.
