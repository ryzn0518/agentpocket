# AgentPocket

This is an independent React Native / Expo mobile client for Herdr and Rex.

- Preserve the existing transport: native fetch over NetBird to the existing HTTP service, using a saved server address and Bearer token. Do not replace it with SSH, Tailscale, a tunnel, a cloud login, or a new HTTPS entry point unless explicitly requested.
- `src/herdr` contains the extracted client/controller/contracts. `scripts/herdr-gateway.ts` is the existing host service's portable source, not a requirement to redeploy a working installation.
- Retain full `machine/terminal` addresses from `hc machine`; do not import Collie's local-only filtering.
- UI is native. Reuse Collie's MIT code with attribution; herdr-mobile's Flutter UI is an interaction reference. Copying GPL code would require a deliberate licensing decision.
- Keep the installed bundle ID and credential storage keys compatible. Keep private app identifiers in an ignored `.env.local` file. Never commit access tokens, private keys, signing profiles, or user session output. Use synthetic hostnames, addresses and account names in tests and examples.
- Never stop or modify a running Herdr instance or gateway as part of a build/test. Use isolated test fixtures and temporary ports.
- Use `pnpm typecheck`, `pnpm test`, and `pnpm format:check`. A production iOS bundle must build without a Metro server.
- Keep source compilation of Expo modules enabled for the current Xcode toolchain. Avoid personal-team-incompatible capabilities such as push, app groups, and associated domains.
