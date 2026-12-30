import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { targets } from "./runtime-files.mjs";

// Only the Work Worker and its compressed service binaries go into src/.
// Compile every target before handing any output to the publisher.
export function bundleWorker(root) {
  const cwd = join(root, "worker");
  const assets = new Map();
  const source = readFileSync(join(cwd, "index.ts"), "utf8");
  assets.set("worker.mjs", stripTypeScriptTypes(source, { mode: "strip" }));
  const checksums = {};
  const dir = mkdtempSync(join(tmpdir(), "work-messages-"));
  try {
    for (const target of targets) {
      const [GOOS, GOARCH] = target.split("-");
      const file = join(dir, target);
      execFileSync(
        "go",
        [
          "build",
          "-mod=readonly",
          "-trimpath",
          "-buildvcs=false",
          "-ldflags=-s -w -buildid=",
          "-o",
          file,
          ".",
        ],
        {
          cwd,
          env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: "0" },
          stdio: "inherit",
        },
      );
      const binary = readFileSync(file);
      if (binary.length > 32 << 20)
        throw new Error("服务超过 Worker 解压上限 " + target);
      checksums[target] = createHash("sha256").update(binary).digest("hex");
      assets.set("bin/" + target + ".br", brotliCompressSync(binary, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: 11,
          [constants.BROTLI_PARAM_SIZE_HINT]: binary.length,
        },
      }));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assets.set("bin/checksums.json", JSON.stringify(checksums, null, 2) + "\n");
  return { assets };
}
