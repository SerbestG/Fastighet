# Agir Home – staging web deployment

Separate Vercel project (`agir-home-r1-staging`), never the production project. Root directory `agir-home/deploy/staging`.
The build runs `vite build --mode staging`, which reads `agir-home/.env.staging` (staging Supabase URL and publishable key
only), and fails if the bundle contains the production project reference. Production builds (`npm run build`, mode
`production`) never read `.env.staging`.
