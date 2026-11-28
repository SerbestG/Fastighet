import { PlanScreen } from '../components/PlanScreen';
import { Header, Pills } from '../components/ui';
import { ALARM_MODES, HOME_SCENES } from '../home/scenes';
import { allPlacements, applyScene, placement, sceneById, setAlarm, useApp } from '../state/store';
import { query } from '../router';
import { fmtNum, fmtTemp, indoorTemp, kwhToday, openWindows, priceNow, totalPower } from '../state/derived';

function Stat({ dot, children }: { dot?: string; children: React.ReactNode }) {
  return (
    <span className="stat">
      {dot && <span className="pill-dot" aria-hidden="true" style={{ background: dot, boxShadow: `0 0 8px ${dot}` }} />}
      {children}
    </span>
  );
}

/** Hem: status, scener, huset. Allt annat finns under Agir och Mer. */
export function Hem() {
  const s = useApp((x) => x);
  const lock = allPlacements(s).find((p) => p.kind === 'lock');
  const olast = lock && s.devices[lock.id] && !s.devices[lock.id].on;
  const win = openWindows(s).length;
  const lugn = olast ? 'Dörren är olåst' : win ? `${win} fönster öppet` : 'Allt är lugnt';
  // Från Enheter och rum: /?enhet=l1 öppnar enhetens kort direkt.
  const enhet = query('enhet');
  return (
    <PlanScreen ctx="hem" layer="hem" defaultSel={enhet && placement(enhet) ? enhet : null}
      top={
        <header className="head hem-head">
          <div className="head-text">
            <span className="status" style={olast || win ? { color: 'var(--varn)', fontWeight: 600 } : { fontWeight: 600 }}>
              {lugn} · {fmtTemp(indoorTemp(s))} inne · {fmtTemp(s.outdoor)} ute
            </span>
            <h1>Villa Agir</h1>
          </div>
        </header>
      }
      chips={<Pills label="Scener" options={[...HOME_SCENES, ...s.customScenes]} value={s.scene} onPick={(id) => applyScene(sceneById(id)!)} />}
    />
  );
}

export function Klimat() {
  const s = useApp((x) => x);
  const smart = allPlacements(s).filter((p) => p.kind === 'heat').some((p) => s.devices[p.id]?.mode === 'eco');
  return (
    <PlanScreen ctx="klimat" layer="klimat"
      top={<Header title="Klimat" status={`Ute ${fmtTemp(s.outdoor)} · elpris ${fmtNum(priceNow(), 2)} kr/kWh`} />}
      chips={
        <div className="stats">
          <Stat dot="#FFB46E">Inne {fmtTemp(indoorTemp(s))}</Stat>
          <Stat dot="#6FB6FF">Ute {fmtTemp(s.outdoor)}</Stat>
          <Stat dot={smart ? '#2CC56F' : '#6C6E72'}>{smart ? 'Smart värme' : 'Komfort överallt'}</Stat>
        </div>
      }
    />
  );
}

export function Energi() {
  const s = useApp((x) => x);
  const kw = totalPower(s);
  return (
    <PlanScreen ctx="energi" layer="energi"
      top={<Header title="Energi" status="312 kr sparat i november" statusColor="#2CC56F" />}
      chips={
        <div className="stats">
          <Stat dot="#2CC56F">{fmtNum(Math.round(kw * 10) / 10)} kW nu</Stat>
          <Stat>{Math.round(kwhToday(s))} kWh idag</Stat>
          <Stat dot={priceNow() > 0.9 ? '#F0A030' : '#FFB46E'}>{fmtNum(priceNow(), 2)} kr</Stat>
        </div>
      }
    />
  );
}

export function Sakerhet() {
  const alarm = useApp((x) => x.alarm);
  return (
    <PlanScreen ctx="sakerhet" layer="sakerhet"
      top={<Header title="Säkerhet" status="Larm, lås och kameror" />}
      chips={<Pills label="Larm" options={ALARM_MODES} value={alarm} onPick={(m) => setAlarm(m)} />}
    />
  );
}
