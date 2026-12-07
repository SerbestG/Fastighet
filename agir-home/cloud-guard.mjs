// Agir Home · build-time guard for the Supabase target (fail closed).
//
// Every build must name its Supabase project in VITE_SUPABASE_URL / VITE_SUPABASE_KEY. There is no default.
// The PRODUCTION project is accepted only when ALL of these hold:
//   * AGIR_ALLOW_PRODUCTION=1 (set only in the Vercel "Production" environment of the production project), and
//   * on Vercel: VERCEL_ENV=production (preview and development builds are refused even if the variable leaks), and
//   * the build is not `--mode staging`.
// Only publishable keys are accepted, so a secret or service-role key can never be bundled into the browser app.
export const PRODUCTION_REF = 'owbfmtzlcbezfhpheyje';

export function checkCloudTarget(env, proc, mode) {
  const url = env.VITE_SUPABASE_URL ?? '', key = env.VITE_SUPABASE_KEY ?? '';
  const fail = (why) => { throw new Error(`Agir Home build refused: ${why}`); };
  if (!url || !key) fail('VITE_SUPABASE_URL and VITE_SUPABASE_KEY must be set (there is no default project).');
  const m = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(url);
  if (!m) fail(`VITE_SUPABASE_URL is not a Supabase project URL: ${url}`);
  if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key)) fail('VITE_SUPABASE_KEY must be a publishable key (sb_publishable_…). Secret and service-role keys never belong in the app.');
  const ref = m[1];
  if (ref === PRODUCTION_REF) {
    if (mode === 'staging') fail('a staging build cannot use the production project.');
    if (proc.AGIR_ALLOW_PRODUCTION !== '1') fail('the production project needs AGIR_ALLOW_PRODUCTION=1 (Production environment only).');
    if (proc.VERCEL && proc.VERCEL_ENV !== 'production') fail(`the production project is refused for Vercel ${proc.VERCEL_ENV ?? 'unknown'} builds.`);
  }
  return { ref, production: ref === PRODUCTION_REF };
}
