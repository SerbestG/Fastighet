import { useCloud } from '../cloud';
import { Header, Link } from '../components/ui';
import { HOME } from '../home/model';
import { Logo } from '../components/Logo';
import { Icon, type IconName } from '../components/Icon';
import { allPlacements, homeScenes, useApp } from '../state/store';
import { fmtNum, fmtTemp, indoorTemp, openWindows, totalPower } from '../state/derived';

interface Tile { to: string; label: string; big: string; sub: string; rgb: string; icon: IconName }

export function Meny() {
  const s = useApp((x) => x);
  const cloud = useCloud();
  const P = allPlacements(s);
  const lock = P.find((p) => p.kind === 'lock');
  const locked = lock ? s.devices[lock.id]?.on : true;
  const win = openWindows(s).length;
  const heating = P.filter((p) => p.kind === 'heat' && s.devices[p.id]?.on && s.devices[p.id].mode !== 'off' && (s.devices[p.id].reading ?? 0) < s.devices[p.id].value).length;
  const active = s.automations.filter((a) => a.on).length;
  const todays = s.events.filter((e) => new Date(e.at).toDateString() === new Date().toDateString());
  const byAgir = todays.filter((e) => e.byAgir).length;
  const alarmTxt = s.alarm === 'off' ? 'avlarmat' : s.alarm === 'perimeter' ? 'skalskydd' : 'larmat';

  const tiles: Tile[] = [
    { to: '/energi', label: 'Energi', big: `${fmtNum(Math.round(totalPower(s) * 10) / 10)} kW`, sub: 'just nu', rgb: '44,197,111', icon: 'bolt' },
    { to: '/scener', label: 'Scener', big: `${homeScenes(s).length} st`, sub: 'ställ in och spara', rgb: '232,70,47', icon: 'spark' },
    { to: '/schema', label: 'Schema', big: `${s.schedules.filter((x) => x.on).length} aktiva`, sub: 'efter tid eller sol', rgb: '255,180,92', icon: 'sun' },
    { to: '/knappar', label: 'Knappar', big: `${P.filter((p) => p.kind === 'button').length} st`, sub: 'tryck, dubbel, långt', rgb: '190,215,255', icon: 'button' },
    { to: '/automationer', label: 'Automationer', big: `${active} aktiva`, sub: 'när något händer', rgb: '212,180,131', icon: 'clock' },
    { to: '/sakerhet', label: 'Säkerhet', big: locked ? 'Låst' : 'Olåst', sub: `${alarmTxt}${win ? ` · ${win} fönster öppet` : ' · allt stängt'}`, rgb: locked ? '240,160,48' : '229,72,77', icon: 'shield' },
    { to: '/klimat', label: 'Klimat', big: fmtTemp(indoorTemp(s)), sub: `${s.outdoor !== null ? `ute ${fmtTemp(s.outdoor)} · ` : ''}${heating} rum värms`, rgb: '255,155,87', icon: 'heat' },
    { to: '/handelser', label: 'Händelser', big: `${todays.length} idag`, sub: `Agir skötte ${byAgir} själv`, rgb: '167,139,250', icon: 'list' },
    { to: '/huset', label: 'Huset', big: '3D', sub: 'planlösningen med alla enheter', rgb: '120,170,220', icon: 'home' },
    { to: '/installningar', label: 'Inställningar', big: `${P.length} enheter`, sub: s.online ? 'allt online' : 'offline', rgb: '164,166,170', icon: 'gear' },
  ];


  return (
    <div className="skarm lista-skarm meny-glod">
      <Header title="Mer" noBack status="Klimat, energi, säkerhet och inställningar" />

      <Link to="/konto" className="kort hushall-kort tryck" style={{ ['--i' as string]: 0 }}>
        <span className="hushall-ava" aria-hidden="true">{HOME.short.slice(0, 2).toUpperCase()}</span>
        <span className="hushall-text"><span className="hushall-namn">{HOME.name}</span><span className="rad-sub">{cloud.household ? `${({ agare: 'Ägare', vuxen: 'Vuxen', barn: 'Barn', gast: 'Gäst' } as Record<string, string>)[cloud.household.role] ?? 'Medlem'} · ${cloud.members.length} ${cloud.members.length === 1 ? 'person' : 'personer'}` : 'Inte delat än · logga in under Konto'}</span></span>
        <span className="avatarer" aria-hidden="true">{s.members.map((m) => <span key={m.id} style={{ background: m.color }} />)}</span>
      </Link>

      <nav aria-label="Huvudmeny" className="rutnat">
        {tiles.map((t, i) => (
          <Link key={t.to} to={t.to} className="kort ruta tryck" style={{ ['--i' as string]: i, background: `radial-gradient(120% 90% at 100% 0%, rgba(${t.rgb},0.22), rgba(${t.rgb},0) 60%), rgba(255,255,255,0.045)` }}>
            <span className="ruta-ikon" aria-hidden="true" style={{ background: `rgba(${t.rgb},0.16)`, color: `rgb(${t.rgb})`, boxShadow: `0 0 18px rgba(${t.rgb},0.25)` }}>
              <Icon name={t.icon} size={18} stroke={2} />
            </span>
            <span className="ruta-text">
              <span className="ruta-label">{t.label}</span>
              <span className="ruta-big">{t.big}</span>
              <span className="ruta-sub">{t.sub}</span>
            </span>
          </Link>
        ))}
      </nav>

      <Link to="/lagg-till" className="kort lagg-till tryck" style={{ ['--i' as string]: 6 }}>
        <Icon name="plus" size={20} stroke={2} />Lägg till enhet eller rum
      </Link>
      <div className="meny-fot"><Logo width={120} /><span>Agir Home för {HOME.name}</span></div>

    </div>
  );
}
