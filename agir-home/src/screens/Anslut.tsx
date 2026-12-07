import { useEffect, useRef, useState } from 'react';
import { Header, SectionLabel } from '../components/ui';
import { Icon } from '../components/Icon';
import { toast } from '../components/toast';
import { loadHAConfig, saveHAConfig } from '../devices';
import { commissionMatter, fetchEntities, matterKod, type HAEntity } from '../devices/homeAssistantAdapter';
import { FLOORS, KIND_LABEL, ROOMS, roomById } from '../home/model';
import { addDevice, allPlacements, patchApp, useApp } from '../state/store';
import { query, reloadTo } from '../router';
import { flushSync } from '../cloud';

/**
 * Anslut Home Assistant direkt i appen – ingen kod, inga miljövariabler.
 * Riktiga enheter kopplas in en i taget; resten av huset fortsätter som demo.
 */
export function Anslut() {
  const s = useApp((x) => x);
  const saved = loadHAConfig();
  const [url, setUrl] = useState(saved?.url ?? '');
  const [token, setToken] = useState(saved?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [entities, setEntities] = useState<HAEntity[] | null>(null);
  // entitet → 'new:<rum>' | 'dev:<agir-id>' | ''
  const [choice, setChoice] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(saved?.map ?? {}).map(([agir, ent]) => [ent, `dev:${agir}`])));

  const [nya, setNya] = useState<string[]>([]);
  const [kod, setKod] = useState('');
  const [parar, setParar] = useState<'nej' | 'parar' | 'klar'>('nej');
  const [skannar, setSkannar] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const kanSkanna = 'BarcodeDetector' in window;

  const P = allPlacements(s);
  const origin = location.origin;

  const test = async () => {
    setBusy(true); setError('');
    try {
      const list = await fetchEntities(url.trim(), token.trim());
      // Nya enheter (inte kopplade än) först, så att den nyss parade syns direkt.
      const kopplade = new Set(Object.values(saved?.map ?? {}));
      list.sort((a, b) => Number(kopplade.has(a.id)) - Number(kopplade.has(b.id)));
      setEntities(list);
      if (!list.length) setError('Anslutningen fungerar, men Home Assistant har inga lampor, brytare eller sensorer än.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Något gick fel.');
    } finally { setBusy(false); }
  };

  // Från "Lägg till enhet": hämta enheterna direkt.
  useEffect(() => { if (saved && query('para') !== null) void test(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const para = async () => {
    const k = matterKod(kod);
    if (!k) { setError('Koden ser inte rätt ut. Den har 11 siffror (t.ex. 3497-011-2332) eller börjar med MT: i QR-koden.'); return; }
    setError(''); setParar('parar');
    const fore = new Set((await fetchEntities(url.trim(), token.trim()).catch(() => [])).map((e) => e.id));
    try {
      await commissionMatter(url.trim(), token.trim(), k);
      // Ge Home Assistant en stund att skapa entiteterna.
      await new Promise((r) => setTimeout(r, 3000));
      const list = await fetchEntities(url.trim(), token.trim());
      const ny = list.filter((e) => !fore.has(e.id)).map((e) => e.id);
      setNya(ny);
      setEntities([...list.filter((e) => ny.includes(e.id)), ...list.filter((e) => !ny.includes(e.id))]);
      setParar('klar'); setKod('');
      toast(ny.length ? `Parad! ${ny.length === 1 ? 'En ny enhet' : `${ny.length} nya enheter`} hittades. Välj rum nedan.` : 'Parad! Välj rum för enheten nedan.');
    } catch (e) { setParar('nej'); setError(e instanceof Error ? e.message : 'Parningen misslyckades.'); }
  };

  // QR-koden på kartongen läses med kameran där webbläsaren kan det.
  useEffect(() => {
    if (!skannar) return;
    let stopp = false, ström: MediaStream | null = null;
    (async () => {
      try {
        ström = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!video.current) return;
        video.current.srcObject = ström; await video.current.play();
        const BD = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        const det = new BD({ formats: ['qr_code'] });
        while (!stopp) {
          const r = await det.detect(video.current).catch(() => []);
          const hit = r.find((x) => x.rawValue.toUpperCase().startsWith('MT:'));
          if (hit) { setKod(hit.rawValue); setSkannar(false); return; }
          await new Promise((res) => setTimeout(res, 250));
        }
      } catch { setError('Kameran gick inte att starta. Skriv in koden i stället.'); setSkannar(false); }
    })();
    return () => { stopp = true; ström?.getTracks().forEach((t) => t.stop()); };
  }, [skannar]);

  const save = () => {
    const map: Record<string, string> = {};
    for (const [ent, c] of Object.entries(choice)) {
      if (!c) continue;
      const e = entities?.find((x) => x.id === ent);
      if (c.startsWith('dev:')) map[c.slice(4)] = ent;
      else if (c.startsWith('new:') && e?.kind) {
        const pl = addDevice(e.kind, c.slice(4), e.name, 'Home Assistant');
        map[pl.id] = ent;
      }
    }
    saveHAConfig({ url: url.trim().replace(/\/$/, ''), token: token.trim(), map });
    // Agir Hub läser kartan från hushållet – nyckeln till Home Assistant stannar i telefonen.
    patchApp({ haMap: map });
    toast(`${Object.keys(map).length} enheter kopplade. Startar om …`);
    // Skicka upp de nya enheterna till hushållet innan appen startas om, annars kan de försvinna.
    void Promise.race([flushSync(), new Promise((r) => setTimeout(r, 4000))]).finally(() => setTimeout(() => reloadTo('/enheter'), 400));
  };

  const disconnect = () => {
    saveHAConfig(null);
    patchApp({ haMap: {} });
    void flushSync();
    toast('Home Assistant är frånkopplat. Startar om …');
    setTimeout(() => reloadTo('/installningar'), 900);
  };

  const count = Object.values(choice).filter(Boolean).length;

  return (
    <div className="skarm lista-skarm">
      <Header title="Home Assistant" backTo="/installningar" backLabel="Inställningar"
        status={saved ? `Ansluten · ${Object.keys(saved.map).length} enheter kopplade` : 'Koppla in riktiga enheter, en i taget'} />

      <div className="kort ny-auto" style={{ marginTop: 20 }}>
        <label className="falt">
          <span className="mini-label">ADRESS</span>
          <input className="agir-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxx.ui.nabu.casa" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <label className="falt">
          <span className="mini-label">NYCKEL (LONG-LIVED ACCESS TOKEN)</span>
          <input className="agir-input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Klistra in nyckeln" autoComplete="off" />
        </label>
        <span className="rad-sub">Skapas i Home Assistant under din profil → Säkerhet. Nyckeln sparas bara i den här telefonen.</span>
        <button className={'knapp-stor tryck' + (url && token && !busy ? '' : ' av')} disabled={!url || !token || busy} onClick={test}>
          {busy ? 'Ansluter …' : entities ? 'Hämta igen' : 'Anslut och hämta enheter'}
        </button>
        {error && <span className="fel" role="alert">{error}</span>}
      </div>

      {saved && (
        <div className="kort ny-auto">
          <span className="ny-auto-titel">Para en ny Matter-enhet</span>
          <span className="rad-sub">Sätt enheten i parningsläge (se kartongen) och skanna QR-koden eller skriv in koden. Home Assistant behöver integrationen Matter.</span>
          {skannar && <video ref={video} playsInline muted style={{ width: '100%', borderRadius: 8, background: '#000' }} />}
          <label className="falt">
            <span className="mini-label">MATTER-KOD</span>
            <input className="agir-input" value={kod} onChange={(e) => setKod(e.target.value)} placeholder="3497-011-2332 eller MT:…" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
          </label>
          <div className="knapprad">
            {kanSkanna && <button className="knapp-stor gra tryck" onClick={() => setSkannar(!skannar)}>{skannar ? 'Avbryt' : 'Skanna QR'}</button>}
            <button className={'knapp-stor tryck' + (kod && parar !== 'parar' ? '' : ' av')} disabled={!kod || parar === 'parar'} onClick={() => void para()}>{parar === 'parar' ? 'Parar … (upp till 2 min)' : 'Para'}</button>
          </div>
        </div>
      )}

      {entities && entities.length > 0 && (
        <>
          <SectionLabel>Hittade i Home Assistant</SectionLabel>
          <span className="rad-sub" style={{ display: 'block', padding: '0 24px 8px' }}>Välj var varje enhet hör hemma. Okopplade enheter syns inte i Agir.</span>
          <div className="enh-rum">
            {entities.map((e) => (
              <div key={e.id} className="enh-rad koppla">
                <span className="enh-ikon" aria-hidden="true"><Icon name={e.kind!} size={17} stroke={1.8} /></span>
                <span className="enh-text">
                  <span className="enh-namn">{e.name}{nya.includes(e.id) && <b className="ny-markering"> · Ny</b>}</span>
                  <span className="enh-sub">{KIND_LABEL[e.kind!]} · {e.id}</span>
                  <select className="koppla-val" aria-label={`Koppla ${e.name}`} value={choice[e.id] ?? ''} onChange={(ev) => setChoice({ ...choice, [e.id]: ev.target.value })}>
                    <option value="">Koppla inte</option>
                    {FLOORS.map((f) => (
                      <optgroup key={f.id} label={`Ny enhet · ${f.label}`}>
                        {ROOMS.filter((r) => r.floor === f.id).map((r) => <option key={r.id} value={`new:${r.id}`}>Ny i {r.def}</option>)}
                      </optgroup>
                    ))}
                    <optgroup label="Ersätt en demoenhet">
                      {P.filter((p) => p.kind === e.kind).map((p) => <option key={p.id} value={`dev:${p.id}`}>{p.name} · {roomById(p.room)?.name}</option>)}
                    </optgroup>
                  </select>
                </span>
              </div>
            ))}
          </div>
          <div style={{ padding: '16px 16px 0' }}>
            <button className={'knapp-stor tryck' + (count ? '' : ' av')} style={{ width: '100%' }} disabled={!count} onClick={save}>
              {count ? `Koppla ${count} ${count === 1 ? 'enhet' : 'enheter'}` : 'Välj minst en enhet'}
            </button>
          </div>
        </>
      )}

      <SectionLabel>Om det inte ansluter</SectionLabel>
      <div className="tip-body" style={{ padding: '4px 24px' }}>
        <span className="rad-sub">Home Assistant måste tillåta Agirs adress. Lägg till det här i <b className="vit">configuration.yaml</b> och starta om Home Assistant:</span>
        <pre className="kod">{`http:\n  cors_allowed_origins:\n    - ${origin}`}</pre>
        <span className="rad-sub">Adressen ska börja med https://. Enklast är Home Assistant Cloud (Nabu Casa), som ger en färdig adress.</span>
      </div>

      {saved && (
        <div style={{ padding: '18px 16px 0' }}>
          <button className="knapp-stor gra tryck" style={{ width: '100%' }} onClick={disconnect}>Koppla från Home Assistant</button>
        </div>
      )}
    </div>
  );
}
