import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const defaultDevHost = "lifeos.local";

const hostPattern = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

export function devHost(env = process.env) {
  // Caddy only falls back to the default when the variable is unset, so an
  // empty or padded value must fail here rather than produce unusable certificates.
  const host = env.LIFEOS_DEV_HOST ?? defaultDevHost;

  if (!hostPattern.test(host)) {
    throw new Error(
      `LIFEOS_DEV_HOST must be a hostname such as ${defaultDevHost} (letters, digits, dots and hyphens), got "${host}".`,
    );
  }

  return host;
}

export function certificatePaths(host) {
  return {
    cert: `.local-https/${host}.pem`,
    key: `.local-https/${host}-key.pem`,
  };
}

function exitOnFailure(result) {
  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  let host;

  try {
    host = devHost();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const probe = spawnSync("mkcert", ["-help"], { stdio: "ignore" });

  if (probe.error?.code === "ENOENT") {
    console.error(
      'mkcert is not installed. Install it with "brew install mkcert" (macOS) or see https://github.com/FiloSottile/mkcert, then rerun pnpm dev:https:setup.',
    );
    process.exit(1);
  }

  exitOnFailure(
    spawnSync("mkcert", ["-install"], { cwd: root, stdio: "inherit" }),
  );

  const { cert, key } = certificatePaths(host);
  mkdirSync(new URL("../.local-https", import.meta.url), { recursive: true });
  exitOnFailure(
    spawnSync("mkcert", ["-cert-file", cert, "-key-file", key, host], {
      cwd: root,
      stdio: "inherit",
    }),
  );

  const caRoot = spawnSync("mkcert", ["-CAROOT"], {
    encoding: "utf8",
  }).stdout?.trim();
  const prefix = host === defaultDevHost ? "" : `LIFEOS_DEV_HOST=${host} `;

  console.log(`
Created ${cert} and ${key}.

Start LifeOS in two terminals:
  ${prefix}pnpm dev
  ${prefix}pnpm dev:https

Then open https://${host}:8443

To trust the certificate on an iPhone:
  1. AirDrop or mail ${caRoot ? `${caRoot}/rootCA.pem` : "rootCA.pem (see mkcert -CAROOT)"} to the iPhone and install the profile.
  2. Turn on full trust in Settings → General → About → Certificate Trust Settings.
Resolving ${host} on the Mac and iPhone is covered separately (OME-309).`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
