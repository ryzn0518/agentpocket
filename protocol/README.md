# AgentPocket wire contract

The phone talks to Hub with native HTTP requests over NetBird. Each request carries a Bearer token. The [mobile schemas](../apps/mobile/src/herdr/contracts.ts) and [Rust handlers](../crates/hub/src/server/mod.rs) describe the payloads.

## Mac workspace

The managed macOS app opens a private `.ap.ui` Unix socket for the [session workspace](../crates/hub/src/server/workspace.rs). The count-only `.ap.sock` endpoint is separate. The native client checks the peer UID and launchd PID, selects a credential from the configured networks and keeps it out of the WebView. The Hub verifies the bearer token before dispatch. No additional TCP listener is created. While waiting for a known NetBird network the managed Mac service can still serve the local workspace.

The workspace supports listing sessions, reading a screen or its history, replying to an idle or finished Agent, choosing an explicit one-time answer and submitting a recognized menu. It cannot submit raw keystrokes or save permission rules. Desktop and phone operations share the same Hub instance, terminal checks, write lock and receipts. A network handoff creates a fresh `gateway_id`. Both clients must read the new target before writing again.

## Compatibility

| Field or route              | Meaning                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ccdriver:v1:`              | Pairing code prefix. The remaining percent-encoded JSON contains `name`, `origin` and `token`. Keep the entire code private. |
| `/api/herdr/health`         | Authenticated check. Keep `service` set to `ccdriver-host` for installed clients.                                            |
| `/api/herdr/agents`         | Snapshot with protocol `t3-herdr-v1`, capabilities, sessions and machines.                                                   |
| `gateway_id`                | Opaque ID for one Hub instance. Discard expired targets and receipts when it changes, including on a network switch.         |
| `pane_id` and `terminal_id` | Preserve the full `machine/terminal` address and verify the terminal instance. Rex uses a block identifier.                  |
| `request_id`                | Retries with the same payload share a receipt. Reusing an ID for a different request fails.                                  |
| `/api/herdr/screen-stream`  | NDJSON with increasing sequence numbers. A full first screen can be followed by patches in UTF-16 code units.                |

Preview and history responses cannot authorize an action. Re-read the live terminal and check the prompt or menu identity before writing. Only advertise capabilities actually implemented by that backend. An uncertain write must never be replayed as a new action automatically.

## Run the tests

```sh
pnpm install --frozen-lockfile
pnpm test:protocol
```

The test uses a temporary HOME, loopback port and a simulated Unix socket. To exercise a packaged copy, run `node --experimental-transform-types protocol/mobile.mjs /path/to/agentpocket-hub`.

`fixtures/` is shared by Rust and mobile tests. Keep the original terminal spacing and line endings. Use synthetic examples only. Upstream Collie samples are covered by the [Collie MIT license](../licenses/collie-MIT.txt).
