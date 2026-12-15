import * as FS from "node:fs/promises";
import * as Path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const exec = promisify(execFile);
const script = fileURLToPath(new URL("../../install.sh", import.meta.url));
const quote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const digest = async (file: string) =>
  createHash("sha256")
    .update(await FS.readFile(file))
    .digest("hex");

async function fixture() {
  const directory = await FS.mkdtemp("/tmp/ccdriver-bootstrap-");
  const bin = Path.join(directory, "bin");
  const assets = Path.join(directory, "assets");
  await FS.mkdir(bin);
  await FS.mkdir(assets);
  const payload = Path.join(directory, "payload");
  await FS.mkdir(payload);
  await FS.writeFile(
    Path.join(payload, "ccdriver-host.mjs"),
    "// fixture only",
  );
  await FS.writeFile(
    Path.join(payload, "install.mjs"),
    `import * as FS from 'node:fs/promises'; await FS.writeFile(process.env.FIXTURE_RECEIPT,JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()})); console.log('fixture setup completed');`,
  );
  await FS.writeFile(Path.join(payload, "README.md"), "English");
  await FS.writeFile(Path.join(payload, "README.zh-CN.md"), "简体中文");
  const archive = Path.join(assets, "ccdriver-host.tar.gz");
  await exec("tar", [
    "-czf",
    archive,
    "-C",
    payload,
    "install.mjs",
    "ccdriver-host.mjs",
    "README.md",
    "README.zh-CN.md",
  ]);
  await FS.writeFile(
    Path.join(assets, "SHA256SUMS"),
    `${await digest(archive)}  ccdriver-host.tar.gz\n`,
  );
  const requestLog = Path.join(directory, "requests");
  const receipt = Path.join(directory, "receipt.json");
  for (const command of [
    "tar",
    // GNU tar delegates decompression to gzip; BSD/BusyBox tar may not.
    "gzip",
    "awk",
    "mkdir",
    "mv",
    "rm",
    "rmdir",
    "mktemp",
    "cp",
    "sha256sum",
    "shasum",
  ]) {
    try {
      const located = await exec("/bin/sh", ["-c", `command -v ${command}`]);
      await FS.symlink(located.stdout.trim(), Path.join(bin, command));
    } catch {
      /* macOS uses shasum. */
    }
  }
  await FS.writeFile(
    Path.join(bin, "uname"),
    '#!/bin/sh\ncase "$1" in -s) echo Darwin;; -m) echo arm64;; esac\n',
    { mode: 0o700 },
  );
  await FS.writeFile(
    Path.join(bin, "curl"),
    `#!/bin/sh
url=''; output=''
while [ "$#" -gt 0 ]; do
 case "$1" in https://*) url=$1;; --output) shift; output=$1;; esac
 shift
done
printf '%s\\n' "$url" >> ${quote(requestLog)}
case "$url" in
 */SHA256SUMS) source=${quote(Path.join(assets, "SHA256SUMS"))};;
 */ccdriver-host.tar.gz) source=${quote(archive)};;
 */SHASUMS256.txt) source=${quote(Path.join(assets, "node-SHASUMS256.txt"))};;
 */node-v24.99.1-darwin-arm64.tar.gz) source=${quote(Path.join(assets, "node.tar.gz"))};;
 *) exit 22;;
esac
cp "$source" "$output"
`,
    { mode: 0o700 },
  );
  const env = {
    ...process.env,
    HOME: Path.join(directory, "home with spaces"),
    PATH: bin,
    TMPDIR: directory,
    XDG_DATA_HOME: Path.join(directory, "data"),
    CCDRIVER_RELEASE_URL: "https://fixture.invalid/releases/latest/download",
    CCDRIVER_NODE: process.execPath,
    FIXTURE_RECEIPT: receipt,
  };
  return {
    directory,
    assets,
    archive,
    requestLog,
    receipt,
    env,
    bin,
    async [Symbol.asyncDispose]() {
      await FS.rm(directory, { recursive: true, force: true });
    },
  };
}

it("downloads and checks a ready-to-run release using an existing Node, with no developer tools", async () => {
  await using f = await fixture();
  const body = await FS.readFile(script, "utf8");
  const result = await new Promise<{ stdout: string }>((resolve, reject) => {
    const child = execFile(
      "/bin/bash",
      ["-s"],
      { env: f.env, cwd: f.directory },
      (error, stdout) => (error ? reject(error) : resolve({ stdout })),
    );
    child.stdin!.end(body);
  });
  expect(result.stdout).toContain("fixture setup completed");
  expect(JSON.parse(await FS.readFile(f.receipt, "utf8"))).toEqual({
    args: [],
    cwd: await FS.realpath(f.directory),
  });
  expect(await FS.readFile(f.requestLog, "utf8")).not.toContain("nodejs.org");
  expect(
    (await FS.readdir(f.directory)).some((n) =>
      n.startsWith("ccdriver-install."),
    ),
  ).toBe(false);
});

it("refuses damaged packages before executing them or installing a runtime", async () => {
  await using f = await fixture();
  await FS.appendFile(f.archive, "corrupted");
  await expect(
    exec("/bin/bash", [script], { env: f.env, cwd: f.directory }),
  ).rejects.toMatchObject({ stderr: expect.stringContaining("下载校验失败") });
  await expect(FS.stat(f.receipt)).rejects.toMatchObject({ code: "ENOENT" });
});

it("provisions and reuses a private Node when no system Node exists", async () => {
  await using f = await fixture();
  const root = Path.join(f.directory, "node-payload");
  const nodeDirectory = "node-v24.99.1-darwin-arm64";
  await FS.mkdir(Path.join(root, nodeDirectory, "bin"), { recursive: true });
  await FS.writeFile(
    Path.join(root, nodeDirectory, "bin/node"),
    `#!/bin/sh\nif [ "$1" = '--version' ]; then echo v24.99.1; else exec ${quote(process.execPath)} "$@"; fi\n`,
    { mode: 0o700 },
  );
  const archive = Path.join(f.assets, "node.tar.gz");
  await exec("tar", ["-czf", archive, "-C", root, nodeDirectory]);
  await FS.writeFile(
    Path.join(f.assets, "node-SHASUMS256.txt"),
    `${await digest(archive)}  ${nodeDirectory}.tar.gz\n`,
  );
  const env = { ...f.env, CCDRIVER_NODE: "" };
  await exec("/bin/bash", [script, "setup", "--dry-run"], {
    env,
    cwd: f.directory,
  });
  expect(JSON.parse(await FS.readFile(f.receipt, "utf8")).args).toEqual([
    "setup",
    "--dry-run",
  ]);
  const installed = Path.join(
    env.HOME,
    "Library/Application Support/CCDriver/runtime",
    nodeDirectory,
    "bin/node",
  );
  expect((await FS.stat(installed)).mode & 0o777).toBe(0o700);
  const before = await FS.readFile(f.requestLog, "utf8");
  expect(before).toContain("https://nodejs.org/dist/v24.99.1/");
  await exec("/bin/bash", [script], { env, cwd: f.directory });
  const after = await FS.readFile(f.requestLog, "utf8");
  expect(after.split("nodejs.org").length).toBe(
    before.split("nodejs.org").length,
  );
});
