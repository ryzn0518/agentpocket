import * as FS from "node:fs/promises";
import * as Path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { builtinModules, createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
export async function buildHost(dependencyRoot = root) {
  const require = createRequire(Path.join(dependencyRoot, "package.json"));
  const { build } = (await import(
    pathToFileURL(require.resolve("esbuild")).href
  )) as typeof import("esbuild");
  const pkg = JSON.parse(
    await FS.readFile(Path.join(root, "package.json"), "utf8"),
  ) as { version: string };
  const directory = Path.join(root, "dist/host");
  const runtime = Path.join(directory, "ccdriver-host.mjs");
  await FS.mkdir(directory, { recursive: true });
  const effectPackage = Path.dirname(require.resolve("effect/package.json"));
  const qrcodePackage = Path.dirname(require.resolve("qrcode/package.json"));
  const licenseFiles = [
    Path.join(root, "LICENSE"),
    Path.join(root, "licenses/collie-MIT.txt"),
    Path.join(root, "licenses/t3code-MIT.txt"),
    Path.join(effectPackage, "LICENSE"),
    Path.join(qrcodePackage, "license"),
  ];
  const embeddedLicenses = (
    await Promise.all(licenseFiles.map((file) => FS.readFile(file, "utf8")))
  )
    .join("\n\n")
    .replace(/\*\//g, "* /");
  const result = await build({
    entryPoints: [Path.join(root, "scripts/ccdriver-host.ts")],
    outfile: runtime,
    bundle: true,
    // Strip source path comments and CommonJS module labels from linked dependencies.
    minify: true,
    platform: "node",
    target: "node24",
    format: "esm",
    // The installed runtime remains licensed even after its archive is removed.
    banner: {
      js: `/*! AgentPocket host and bundled MIT licenses\n${embeddedLicenses}\n*/`,
    },
    define: { CCDRIVER_HOST_VERSION: JSON.stringify(pkg.version) },
    metafile: true,
    legalComments: "eof",
    plugins: [
      {
        name: "host-dependencies",
        setup(builder) {
          builder.onResolve(
            { filter: /^(?:effect|qrcode)(?:\/|$)/ },
            (args) => ({
              path: require.resolve(args.path),
            }),
          );
        },
      },
    ],
  });
  const bundled = await FS.readFile(runtime, "utf8");
  const sourcePaths = [root, dependencyRoot, effectPackage, qrcodePackage];
  if (
    sourcePaths.some((path) => {
      const relative = Path.relative(process.cwd(), path);
      return (
        bundled.includes(path) ||
        (relative.startsWith("../") && bundled.includes(relative))
      );
    })
  )
    throw new Error("网关构建产物包含本地源码路径，已停止打包。");
  const external = Object.values(result.metafile.outputs)
    .flatMap((output) => output.imports)
    .filter(
      (i) =>
        i.external &&
        !i.path.startsWith("node:") &&
        !builtinModules.includes(i.path),
    );
  if (external.length)
    throw new Error(
      `独立包仍依赖外部模块：${external.map((i) => i.path).join(", ")}`,
    );
  await FS.writeFile(
    Path.join(directory, "ccdriver-host"),
    `#!/bin/sh\nexec node "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/ccdriver-host.mjs" "$@"\n`,
    { mode: 0o755 },
  );
  // The standalone archive has its own README names and no docs/ directory.
  const guides = [
    ["host.en.md", "README.md"],
    ["host.md", "README.zh-CN.md"],
    ["host-development.md", "host-development.md"],
  ] as const;
  for (const [source, target] of guides) {
    const markdown = await FS.readFile(Path.join(root, "docs", source), "utf8");
    await FS.writeFile(
      Path.join(directory, target),
      markdown
        .replaceAll("](host.en.md)", "](README.md)")
        .replaceAll("](host.md)", "](README.zh-CN.md)"),
    );
  }
  await FS.copyFile(
    Path.join(root, "install.mjs"),
    Path.join(directory, "install.mjs"),
  );
  // Preserve upstream license notices in the redistributable package.
  await FS.copyFile(
    Path.join(effectPackage, "LICENSE"),
    Path.join(directory, "LICENSE-effect"),
  );
  await FS.copyFile(
    Path.join(qrcodePackage, "license"),
    Path.join(directory, "LICENSE-qrcode"),
  );
  const notices = await Promise.all([
    FS.readFile(Path.join(root, "licenses/collie-MIT.txt"), "utf8"),
    FS.readFile(Path.join(root, "licenses/t3code-MIT.txt"), "utf8"),
    FS.readFile(Path.join(effectPackage, "THIRD_PARTY_NOTICES.md"), "utf8"),
    FS.readFile(Path.join(qrcodePackage, "license"), "utf8"),
  ]);
  await FS.writeFile(
    Path.join(directory, "THIRD_PARTY_NOTICES.txt"),
    `Collie (MIT)\n${notices[0]}\nT3 Code (MIT)\n${notices[1]}\nEffect notices\n${notices[2]}\nqrcode (MIT)\n${notices[3]}`,
  );
  await FS.copyFile(
    Path.join(root, "LICENSE"),
    Path.join(directory, "LICENSE"),
  );
  const archive = Path.join(root, `dist/ccdriver-host-${pkg.version}.tar.gz`);
  await promisify(execFile)("tar", [
    "-czf",
    archive,
    "-C",
    directory,
    "ccdriver-host",
    "ccdriver-host.mjs",
    "install.mjs",
    ...guides.map(([, target]) => target),
    "LICENSE",
    "LICENSE-effect",
    "LICENSE-qrcode",
    "THIRD_PARTY_NOTICES.txt",
  ]);
  const releaseArchive = Path.join(root, "dist/ccdriver-host.tar.gz");
  const installer = Path.join(root, "dist/install.sh");
  const manifest = Path.join(root, "dist/SHA256SUMS");
  await FS.copyFile(archive, releaseArchive);
  await FS.copyFile(Path.join(root, "install.sh"), installer);
  const checksums = await Promise.all(
    [releaseArchive, installer].map(
      async (file) =>
        `${createHash("sha256")
          .update(await FS.readFile(file))
          .digest("hex")}  ${Path.basename(file)}\n`,
    ),
  );
  await FS.writeFile(manifest, checksums.join(""));
  return { runtime, archive, releaseArchive, installer, manifest };
}
if (
  process.argv[1] &&
  (await FS.realpath(process.argv[1]).catch(() => undefined)) ===
    fileURLToPath(import.meta.url)
) {
  const { archive } = await buildHost();
  console.log(`独立网关安装包：${archive}`);
}
