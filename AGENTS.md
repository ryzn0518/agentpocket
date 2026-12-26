# AgentPocket

AgentPocket is a workspace for the mobile app, the macOS desktop app, and the Rust Hub for Herdr and Rex.

- Preserve the existing transport: native fetch over NetBird to the existing HTTP service, using a saved server address and Bearer token. Do not replace it with SSH, Tailscale, a tunnel, a cloud login, or a new HTTPS entry point unless explicitly requested.
- `apps/mobile/src/herdr` contains the client, controller and contracts. `apps/desktop` manages the standalone service in `crates/hub`. Keep shared test fixtures under `protocol/fixtures`. Source changes do not require deploying to a working installation.
- Retain full `machine/terminal` addresses from `hc machine`; do not import Collie's local-only filtering.
- Mobile UI is native. Reuse Collie's MIT code with attribution; herdr-mobile's Flutter UI is an interaction reference. Copying GPL code would require a deliberate licensing decision.
- Keep the installed bundle ID and credential storage keys compatible. Keep private app identifiers in an ignored `apps/mobile/.env.local` file. Never commit access tokens, private keys, signing profiles, or user session output. Use synthetic hostnames, addresses and account names in tests and examples.
- Never stop or modify a running Herdr instance or Hub as part of a build/test. Use isolated test fixtures and temporary ports.
- Use `pnpm typecheck`, `pnpm test`, and `pnpm format:check`. For Hub or protocol changes run `pnpm test:hub`, `pnpm test:protocol` and `cargo fmt --all --check`. A production iOS bundle must build without a Metro server.
- Keep source compilation of Expo modules enabled for the current Xcode toolchain. Avoid personal-team-incompatible capabilities such as push, app groups, and associated domains.
