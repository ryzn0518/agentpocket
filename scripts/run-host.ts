import { spawn } from "node:child_process";
import { buildHost } from "./build-host.ts";

// The installed service always runs a copied, dependency-free build, never the checkout.
const { runtime } = await buildHost();
const child = spawn(process.execPath, [runtime, ...process.argv.slice(2)], {
  stdio: "inherit",
});
child.once("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
