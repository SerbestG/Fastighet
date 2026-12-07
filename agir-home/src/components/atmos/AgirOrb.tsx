export type OrbLage = 'lugn' | 'uppmarksam' | 'lyssnar' | 'tanker';

/** Agirs närvaro: andas lugnt, lyser starkare när något behöver uppmärksamhet, vibrerar när den lyssnar. */
export function AgirOrb({ lage = 'lugn', storlek = 44 }: { lage?: OrbLage; storlek?: number }) {
  return (
    <span className={'at-orb at-orb-' + lage} style={{ width: storlek, height: storlek }} aria-hidden="true">
      <span className="at-orb-glod" />
      <span className="at-orb-karna" />
      <span className="at-orb-glans" />
    </span>
  );
}
