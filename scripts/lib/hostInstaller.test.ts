import * as FS from "node:fs/promises";
import * as Path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { prepareBuildDependencies } from "../../install.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(Path.join(root, "package.json"));

it("runs the installer through a symlink, including macOS temporary directory aliases", async () => {
  const directory = await FS.mkdtemp("/tmp/ccdriver-installer-link-");
  try {
    const entry = Path.join(directory, "install.mjs");
    await FS.symlink(Path.join(root, "install.mjs"), entry);
    const result = await promisify(execFile)(process.execPath, [
      entry,
      "--help",
    ]);
    expect(result.stdout).toContain("AgentPocket 电脑端安装入口");
  } finally {
    await FS.rm(directory, { recursive: true, force: true });
  }
});

it("prepares only pinned gateway dependencies outside the checkout and cleans them after use", async () => {
  const directory = await FS.mkdtemp("/tmp/ccdriver-installer-source-");
  let dependencyDirectory = "";
  try {
    const pkg = JSON.parse(
      await FS.readFile(Path.join(root, "package.json"), "utf8"),
    );
    await FS.writeFile(
      Path.join(directory, "package.json"),
      JSON.stringify(pkg),
    );
    const dependencies = await prepareBuildDependencies(
      directory,
      async (_file, args, cwd) => {
        expect(cwd).toBe(directory);
        dependencyDirectory = args[args.indexOf("--prefix") + 1]!;
        expect(dependencyDirectory.startsWith(directory)).toBe(false);
        const minimal = JSON.parse(
          await FS.readFile(
            Path.join(dependencyDirectory, "package.json"),
            "utf8",
          ),
        );
        expect(minimal.dependencies).toEqual({
          esbuild: pkg.devDependencies.esbuild,
          effect: pkg.dependencies.effect,
          qrcode: pkg.devDependencies.qrcode,
        });
        expect(args).toContain("--ignore-scripts");
        expect(args).toContain("--include=optional");
        await FS.mkdir(Path.join(dependencyDirectory, "node_modules"));
        // Simulate npm's filesystem result without network or package scripts.
        for (const name of ["esbuild", "effect", "qrcode"]) {
          await FS.symlink(
            Path.dirname(require.resolve(`${name}/package.json`)),
            Path.join(dependencyDirectory, "node_modules", name),
            "dir",
          );
        }
        return 0;
      },
    );
    expect(dependencies.directory).toBe(dependencyDirectory);
    await expect(
      FS.stat(Path.join(directory, "node_modules")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await dependencies.cleanup();
    await expect(FS.stat(dependencyDirectory)).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      (await FS.stat(require.resolve("effect/package.json"))).isFile(),
    ).toBe(true);
  } finally {
    await FS.rm(directory, { recursive: true, force: true });
    if (dependencyDirectory)
      await FS.rm(dependencyDirectory, { recursive: true, force: true });
  }
});

it("cleans temporary build dependencies on npm failure without modifying the source manifest", async () => {
  const directory = await FS.mkdtemp("/tmp/ccdriver-installer-failed-");
  let dependencyDirectory = "";
  try {
    const manifest = JSON.stringify({
      devDependencies: { esbuild: "0.28.2", qrcode: "1.5.4" },
      dependencies: { effect: "4.1.2" },
    });
    await FS.writeFile(Path.join(directory, "package.json"), manifest);
    await expect(
      prepareBuildDependencies(directory, async (_file, args) => {
        dependencyDirectory = args[args.indexOf("--prefix") + 1]!;
        return 1;
      }),
    ).rejects.toThrow("构建依赖未准备完成");
    await expect(FS.stat(dependencyDirectory)).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      await FS.readFile(Path.join(directory, "package.json"), "utf8"),
    ).toBe(manifest);
  } finally {
    await FS.rm(directory, { recursive: true, force: true });
  }
});
