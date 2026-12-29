import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { bundleWorker } from "./bundle.mjs";
const root = dirname(import.meta.dirname);
const { assets } = bundleWorker(root);
for (const [path, data] of assets) {
  const file = join(root, "src", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}
console.log("已构建六个平台的独立 Go 消息服务");
