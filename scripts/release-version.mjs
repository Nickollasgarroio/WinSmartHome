// Prepara a versão publicada pelo CI: node scripts/release-version.mjs <número da execução>
// Usa X.Y do package.json e troca o Z pelo número, sempre crescente, em todos os arquivos.
import { readFileSync, writeFileSync } from "node:fs";

const run = process.argv[2];
if (!/^\d+$/.test(run ?? "")) throw new Error("Usage: release-version.mjs <run number>");
const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
if (conf.plugins.updater.pubkey.startsWith("REPLACE_")) {
  throw new Error("Updater public key missing in src-tauri/tauri.conf.json (see docs/RELEASES.md)");
}
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const version = [...pkg.version.split(".").slice(0, 2), run].join(".");

pkg.version = conf.version = version;
writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
writeFileSync("src-tauri/tauri.conf.json", JSON.stringify(conf, null, 2) + "\n");
for (const [file, re] of [
  ["src-tauri/Cargo.toml", /(name = "winsmarthome"\r?\nversion = ")[^"]+/],
  ["src-tauri/Cargo.lock", /(name = "winsmarthome"\r?\nversion = ")[^"]+/],
]) {
  const text = readFileSync(file, "utf8");
  if (!re.test(text)) throw new Error(`Version not found in ${file}`);
  writeFileSync(file, text.replace(re, `$1${version}`));
}
console.log(version);
