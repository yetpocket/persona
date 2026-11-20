// Compile the same pinned RFC 9807 implementation used by the hub for the browser.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, copyFileSync, chmodSync, rmSync, readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { goLicensePath } from "./go-license.mjs";

const server = fileURLToPath(new URL("../../server/", import.meta.url));
const output = fileURLToPath(new URL("../public/pake/", import.meta.url));
mkdirSync(output, { recursive: true });
// The server's Go module asks for a newer Go than this machine's default may be. PERSONA_GO names the program to use;
// otherwise `go` itself, then every version a goenv install keeps beside it, newest first. A Go older than 1.21 cannot
// fetch the newer toolchain by itself, so the first candidate that answers `go env GOROOT` under GOTOOLCHAIN wins.
const wanted = /^go\s+(\S+)$/m.exec(readFileSync(join(server, "go.mod"), "utf8"))?.[1] ?? "1.27.1";
const candidates = [process.env.PERSONA_GO, "go"];
for (const root of [process.env.GOENV_ROOT, `${process.env.HOME ?? ""}/.goenv`]) {
  if (!root || !existsSync(join(root, "versions"))) continue;
  const versions = readdirSync(join(root, "versions")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const version of versions.reverse()) candidates.push(join(root, "versions", version, "bin", "go"));
}
const env = { ...process.env, GOTOOLCHAIN: `go${wanted}`, GOOS: "js", GOARCH: "wasm" };
// A goenv shim may export the version it wraps as GOROOT; the toolchain this run settles on has its own.
delete env.GOROOT;
let go;
let goroot;
for (const candidate of candidates) {
  if (!candidate) continue;
  const answer = spawnSync(candidate, ["env", "GOROOT"], { cwd: server, env, encoding: "utf8" });
  if (answer.status === 0 && answer.stdout.trim()) { go = candidate; goroot = answer.stdout.trim(); break; }
}
if (!go) throw new Error(`build-pake: no Go able to run Go ${wanted}; set PERSONA_GO to a Go 1.21 or newer`);
execFileSync(go, ["build", "-trimpath", "-ldflags=-s -w", "-o", resolve(output, "client.wasm"), "./cmd/password-wasm"], {
  cwd: server, env, stdio: "inherit",
});
const runtime = resolve(output, "wasm_exec.js");
rmSync(runtime, { force: true }); // Go module-cache files may be read-only, including a previous copy.
copyFileSync(resolve(goroot, "lib/wasm/wasm_exec.js"), runtime);
chmodSync(runtime, 0o644);

// Ship the exact licenses of the Go runtime and all modules compiled into the WASM client.
const dependencies = execFileSync(go, ["list", "-deps", "-f",
  "{{if and .Module (not .Module.Main)}}{{.Module.Path}}\t{{.Module.Version}}\t{{.Module.Dir}}{{end}}", "./cmd/password-wasm"], {
  cwd: server, env, encoding: "utf8",
}).trim().split("\n").filter(Boolean);
const licenses = new Map();
for (const dependency of dependencies) {
  const [name, version, directory] = dependency.split("\t");
  licenses.set(`${name} ${version}`, readFileSync(resolve(directory, "LICENSE"), "utf8"));
}
const toolchain = execFileSync(go, ["env", "GOVERSION"], { cwd: server, env, encoding: "utf8" }).trim();
licenses.set(`Go runtime and standard library (${toolchain})`, readFileSync(goLicensePath(goroot), "utf8"));
writeFileSync(resolve(output, "THIRD_PARTY_NOTICES.txt"), "Persona password login WebAssembly client\n\n" +
  [...licenses].sort(([a], [b]) => a.localeCompare(b)).map(([name, license]) => `${name}\n${"=".repeat(name.length)}\n\n${license.trim()}\n`).join("\n"));
