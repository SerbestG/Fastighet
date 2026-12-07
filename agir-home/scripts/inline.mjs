// Gör en fristående sida av bygget (för förhandsvisning på claude.ai):
// JS, CSS och typsnitt bakas in i en enda HTML-fil, utan doctype/head/body.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist-artifact';
const assets = join(dir, 'assets');
const files = readdirSync(assets);
// Bara huvudfilen. Småbitar som importerar den (t.ex. Supabase reserv för ws, som aldrig används i webbläsaren) skulle
// försöka hämta en fil som inte finns i den inbakade sidan.
const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(assets, f), 'utf8')).filter((c) => !/^import\{[^}]*\}from"\.\/index-/.test(c)).join('\n');
let css = files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(assets, f), 'utf8')).join('\n');

// Bara woff2 (alla moderna webbläsare); woff-reserverna tas bort.
css = css.replace(/url\(\.?\/?(?:assets\/)?([^)]+?\.(woff2|woff))\)(\s*format\("[^"]+"\))?,?/g, (m, f, ext, fmt) => {
  if (ext === 'woff') return '';
  const data = readFileSync(join(assets, f.replace(/^.*\//, ''))).toString('base64');
  return `url(data:font/woff2;base64,${data})${fmt ?? ''}`;
}).replace(/,\s*;/g, ';');

const page = `<title>Agir Home</title>
<meta name="theme-color" content="#252522">
<style>${css}
/* Inbäddad: ramen lägger själv till säkerhetsmarginaler upptill och nedtill. */
:root { --top: 0px; --bot: 0px; }
.plan-skarm { height: calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)); }
</style>
<div id="root"></div>
<script type="module">${js.replace(/<\/script/g, '<\\/script')}</script>
`;
writeFileSync(join(dir, 'agir-home.html'), page);
console.log(`agir-home.html: ${(page.length / 1024).toFixed(0)} kB`);
