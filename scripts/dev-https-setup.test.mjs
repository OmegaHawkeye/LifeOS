import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { certificatePaths, devHost } from "./dev-https-setup.mjs";

const checkout = fileURLToPath(new URL("..", import.meta.url));
const checkoutCertificates = join(checkout, ".local-https");
const caddyfile = readFileSync(join(checkout, "Caddyfile.dev"), "utf8");
const placeholder = "{$LIFEOS_DEV_HOST:lifeos.local}";

let tmp;
let certificatesBefore;

function snapshot(directory) {
  if (!existsSync(directory)) {
    return "absent";
  }

  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);

      return `${file.slice(directory.length)} ${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
    })
    .sort();
}

// Caddy replaces {$NAME:default} with the environment value, or the default only when unset.
function expandEnvPlaceholders(text, env) {
  return text.replace(
    /\{\$([A-Za-z0-9_]+):([^}]*)\}/g,
    (_, name, fallback) => env[name] ?? fallback,
  );
}

function siteLine(text) {
  return text.split("\n").find((line) => line.startsWith("https://"));
}

function tlsPaths(text) {
  const [, cert, key] = text
    .split("\n")
    .find((line) => line.trim().startsWith("tls "))
    .trim()
    .split(/\s+/);

  return { cert, key };
}

let sandboxCount = 0;

function createSandbox({ withStub }) {
  const base = join(tmp, `case-${sandboxCount++}`);
  const root = join(base, "root");
  const bin = join(base, "bin");
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(base, "home"));
  copyFileSync(join(checkout, ".gitignore"), join(root, ".gitignore"));
  copyFileSync(
    join(checkout, "scripts/dev-https-setup.mjs"),
    join(root, "scripts/dev-https-setup.mjs"),
  );

  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "--quiet");
  git("add", ".");
  git(
    "-c",
    "user.name=LifeOS test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--quiet",
    "-m",
    "fixture",
  );

  if (withStub) {
    const stub = join(bin, "mkcert");
    writeFileSync(
      stub,
      `#!${process.execPath}
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(base, "calls.log"))}, JSON.stringify(args) + "\\n");
if (args[0] === "-CAROOT") {
  console.log(${JSON.stringify(join(base, "ca"))});
} else if (args[0] === "-cert-file") {
  fs.writeFileSync(path.resolve(args[1]), "certificate for " + args[4]);
  fs.writeFileSync(path.resolve(args[3]), "key for " + args[4]);
}
`,
    );
    chmodSync(stub, 0o755);
  }

  const run = (hostEnv = {}) => {
    const env = {
      PATH: bin,
      HOME: join(base, "home"),
      CAROOT: join(base, "ca"),
      ...hostEnv,
    };

    return {
      env,
      result: spawnSync(process.execPath, ["scripts/dev-https-setup.mjs"], {
        cwd: root,
        env,
        encoding: "utf8",
      }),
    };
  };

  const calls = () => {
    const log = join(base, "calls.log");

    return existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : null;
  };

  return { root, bin, run, calls, git };
}

before(() => {
  certificatesBefore = snapshot(checkoutCertificates);
  tmp = mkdtempSync(join(tmpdir(), "lifeos-https-"));
});

after(() => {
  try {
    assert.deepEqual(snapshot(checkoutCertificates), certificatesBefore);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("defaults the dev host to lifeos.local only when unset", () => {
  assert.equal(devHost({}), "lifeos.local");
  assert.equal(devHost({ LIFEOS_DEV_HOST: "foo.test" }), "foo.test");
});

test("rejects dev hosts that are not plain hostnames", () => {
  for (const host of [
    "",
    " foo.test ",
    "../x",
    "a/b",
    "-rf",
    "foo.",
    "foo bar",
  ]) {
    assert.throws(() => devHost({ LIFEOS_DEV_HOST: host }), /LIFEOS_DEV_HOST/);
  }
});

test("names certificates after the host", () => {
  assert.deepEqual(certificatePaths("foo.test"), {
    cert: ".local-https/foo.test.pem",
    key: ".local-https/foo.test-key.pem",
  });
});

test("Caddyfile.dev reads the host only from LIFEOS_DEV_HOST", () => {
  assert.equal(siteLine(caddyfile), `https://${placeholder}:8443 {`);
  assert.deepEqual(tlsPaths(caddyfile), {
    cert: `.local-https/${placeholder}.pem`,
    key: `.local-https/${placeholder}-key.pem`,
  });
  assert.equal(
    caddyfile.replaceAll(placeholder, "").includes("lifeos.local"),
    false,
  );
});

for (const [env, host] of [
  [{}, "lifeos.local"],
  [{ LIFEOS_DEV_HOST: "foo.test" }, "foo.test"],
]) {
  test(`Caddyfile.dev serves ${host} with the setup script's certificates`, () => {
    const expanded = expandEnvPlaceholders(caddyfile, env);

    assert.equal(siteLine(expanded), `https://${host}:8443 {`);
    assert.deepEqual(tlsPaths(expanded), certificatePaths(host));

    if (host !== "lifeos.local") {
      assert.equal(expanded.includes("lifeos.local"), false);
    }
  });
}

test("fails clearly when mkcert is missing", () => {
  const sandbox = createSandbox({ withStub: false });
  const { env, result } = sandbox.run();

  assert.deepEqual(readdirSync(sandbox.bin), []);
  assert.equal(env.PATH, sandbox.bin);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /mkcert is not installed/);
  assert.equal(existsSync(join(sandbox.root, ".local-https")), false);
});

for (const host of ["../x", "", " foo.test "]) {
  test(`rejects LIFEOS_DEV_HOST=${JSON.stringify(host)} before calling mkcert`, () => {
    const sandbox = createSandbox({ withStub: true });
    const { result } = sandbox.run({ LIFEOS_DEV_HOST: host });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /LIFEOS_DEV_HOST/);
    assert.equal(existsSync(join(sandbox.root, ".local-https")), false);
    assert.equal(sandbox.calls(), null);
  });
}

test("creates certificates for the default and a custom host without touching tracked files", () => {
  const sandbox = createSandbox({ withStub: true });

  const defaultRun = sandbox.run();
  assert.equal(defaultRun.result.status, 0, defaultRun.result.stderr);
  assert.match(defaultRun.result.stdout, /https:\/\/lifeos\.local:8443/);
  assert.match(defaultRun.result.stdout, /rootCA\.pem/);

  const customRun = sandbox.run({ LIFEOS_DEV_HOST: "foo.test" });
  assert.equal(customRun.result.status, 0, customRun.result.stderr);
  assert.match(customRun.result.stdout, /https:\/\/foo\.test:8443/);
  assert.match(
    customRun.result.stdout,
    /LIFEOS_DEV_HOST=foo\.test pnpm dev:https/,
  );

  for (const host of ["lifeos.local", "foo.test"]) {
    const { cert, key } = certificatePaths(host);
    assert.equal(existsSync(join(sandbox.root, cert)), true);
    assert.equal(existsSync(join(sandbox.root, key)), true);
  }

  const calls = sandbox.calls();
  assert.ok(calls.some((args) => args[0] === "-install"));
  assert.ok(
    calls.some(
      (args) =>
        JSON.stringify(args) ===
        JSON.stringify([
          "-cert-file",
          ".local-https/foo.test.pem",
          "-key-file",
          ".local-https/foo.test-key.pem",
          "foo.test",
        ]),
    ),
  );
  assert.equal(sandbox.git("status", "--porcelain"), "");
});
