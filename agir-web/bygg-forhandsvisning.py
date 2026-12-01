"""Bakar ihop webbplatsen till en enda HTML-fil (bilder som data-URL) för förhandsvisning."""
import base64, re, sys, pathlib
rot = pathlib.Path(__file__).parent
ut = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else rot / 'agir-web.html'
def data(p):
    f = rot / p
    mime = 'image/png' if f.suffix == '.png' else 'image/jpeg'
    return f'data:{mime};base64,' + base64.b64encode(f.read_bytes()).decode()
html = (rot / 'index.html').read_text()
css = (rot / 'styles.css').read_text()
js = (rot / 'main.js').read_text()
css = re.sub(r'url\((img/[^)]+)\)', lambda m: f'url({data(m.group(1))})', css)
html = re.sub(r'(src|content)="(img/[^"]+)"', lambda m: f'{m.group(1)}="{data(m.group(2))}"', html)
html = html.replace('<link rel="stylesheet" href="styles.css">', f'<style>{css}</style>')
html = html.replace('<script src="main.js"></script>', f'<script>{js}</script>')
html = re.sub(r'<link rel="icon"[^>]*>\n', '', html)
ut.write_text(html)
print(ut, round(len(html) / 1024), 'kB')
