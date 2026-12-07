import agir from '../assets/logo/agir.png';
import home from '../assets/logo/home.png';

/** AGIR HOME – ordbilden. Färgerna följer temat: AGIR i textfärg, HOME och linjen i sand. */
export function Logo({ width = 180, className = '' }: { width?: number; className?: string }) {
  return (
    <span className={'logo ' + className} role="img" aria-label="Agir Home" style={{ width }}>
      <span className="logo-agir" style={{ WebkitMaskImage: `url(${agir})`, maskImage: `url(${agir})` }} />
      <span className="logo-home" style={{ WebkitMaskImage: `url(${home})`, maskImage: `url(${home})` }} />
    </span>
  );
}
