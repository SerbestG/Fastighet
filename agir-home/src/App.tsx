import { useEffect } from 'react';
import { go, query, usePath } from './router';
import { applyScene, sceneById, useApp } from './state/store';
import { Toaster } from './components/toast';
import { Bekrafta } from './components/Bekrafta';
import { AtmosfarLager } from './components/atmos/Atmosfar';
import { AgirArk } from './screens/AgirArk';
import { applyTema } from './theme';
import { Logo } from './components/Logo';
import { Ringklocka } from './components/Ringklocka';
import { Energi, Huset, Klimat, Sakerhet } from './screens/PlanScreens';
import { Hem } from './screens/Hem';
import { TAB_PATHS, TabBar } from './components/TabBar';
import { Automation, Meny } from './screens/Meny';
import { Vagg } from './screens/Vagg';
import { Agir } from './screens/Agir';
import { Automationer, Handelser, Hushallet, Installningar } from './screens/Lists';
import { LaggTill, Valkommen } from './screens/Flows';
import { Enheter } from './screens/Enheter';
import { Anslut } from './screens/Anslut';
import { Sortiment } from './screens/Sortiment';
import { Rum, Rummen } from './screens/Rum';
import { Konto } from './screens/Konto';
import { Kamera } from './screens/Kamera';
import { Integritet } from './screens/Integritet';
import { Kamerahandelser } from './screens/Kamerahandelser';
import { Knappar, ScenEditor, Scener, SchemaEditor, Scheman } from './screens/Styrning';

const ROUTES: Record<string, () => JSX.Element> = {
  '/': Hem, '/kontroller': Hem, '/ljus': Hem, '/huset': Huset, '/klimat': Klimat, '/energi': Energi, '/sakerhet': Sakerhet,
  '/meny': Meny, '/automation': Automation, '/agir': Agir, '/automationer': Automationer, '/hushallet': Hushallet, '/installningar': Installningar,
  '/handelser': Handelser, '/lagg-till': LaggTill, '/valkommen': Valkommen, '/enheter': Enheter,
  '/anslut': Anslut, '/sortiment': Sortiment,
  '/rum': Rum, '/rummen': Rummen, '/scener': Scener, '/scen': ScenEditor, '/schema': Scheman, '/schema-ny': SchemaEditor, '/knappar': Knappar, '/konto': Konto, '/kamera': Kamera, '/kamerahandelser': Kamerahandelser, '/integritet': Integritet, '/vagg': Vagg,
};

const TITLES: Record<string, string> = {
  '/': 'Hem', '/kontroller': 'Kontroller', '/ljus': 'Ljus', '/klimat': 'Klimat', '/energi': 'Energi', '/sakerhet': 'Säkerhet',
  '/meny': 'Meny', '/automation': 'Automation', '/agir': 'Agir', '/automationer': 'Automationer', '/hushallet': 'Hushållet', '/installningar': 'Inställningar',
  '/handelser': 'Händelser', '/lagg-till': 'Lägg till enhet', '/valkommen': 'Välkommen', '/enheter': 'Enheter och rum',
  '/anslut': 'Home Assistant', '/sortiment': 'Sortiment', '/huset': 'Huset',
  '/rum': 'Rum', '/rummen': 'Rum', '/scener': 'Scener', '/scen': 'Scen', '/schema': 'Schema', '/schema-ny': 'Schema', '/knappar': 'Knappar', '/konto': 'Konto', '/kamera': 'Kamera', '/kamerahandelser': 'Kamerahändelser', '/integritet': 'Integritet', '/vagg': 'Agir Wall',
};

export function App() {
  const path = usePath();
  const ready = useApp((s) => s.ready);
  const onboarded = useApp((s) => s.onboarded);

  // Genvägar från hemskärmen (håll inne appikonen): /?scen=natt
  useEffect(() => {
    if (!ready) return;
    const q = query('scen');
    if (q) { const sc = sceneById(q); if (sc) applyScene(sc); go('/', { replace: true }); }
    if (!onboarded && path === '/') go('/valkommen', { replace: true });
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const tema = useApp((s) => s.tema);
  useEffect(() => { applyTema(tema); const t = window.setInterval(() => applyTema(tema), 60000); return () => window.clearInterval(t); }, [tema]);
  useEffect(() => { document.title = `${TITLES[path] ?? 'Agir Home'} · Agir Home`; }, [path]);

  const Screen = ROUTES[path] ?? Hem;
  if (!ready) return <div className="laddar" aria-label="Laddar"><Logo width={160} className="laddar-logo" /></div>;
  const tabs = TAB_PATHS.includes(path);
  return (
    <>
      <AtmosfarLager />
      <main className={'app' + (tabs ? ' med-flikar' : '') + (path === '/vagg' ? ' app-vagg' : '')} key={path}><Screen /></main>
      {tabs && <TabBar path={path} />}
      <Toaster />
      <AgirArk />
      <Bekrafta />
      <Ringklocka />
    </>
  );
}
