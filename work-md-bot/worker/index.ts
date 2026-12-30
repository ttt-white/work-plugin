// Node is a transport bridge. Storage, planning and schedules live in Go.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { brotliDecompressSync } from "node:zlib";
import type { WorkerAPI } from "../src/sdk.ts";
function startService() {
  const system = process.platform === "win32" ? "windows" : process.platform;
  const cpu = process.arch === "x64" ? "amd64" : process.arch;
  const target = system + "-" + cpu;
  const hashes = JSON.parse(
    readFileSync(new URL("./bin/checksums.json", import.meta.url), "utf8"),
  );
  if (!Object.hasOwn(hashes, target))
    throw Error("当前系统不在这个插件包的支持范围内。");
  const binary = brotliDecompressSync(
    readFileSync(new URL("./bin/" + target + ".br", import.meta.url)),
    {
      maxOutputLength: 32 << 20,
    },
  );
  if (createHash("sha256").update(binary).digest("hex") !== hashes[target])
    throw Error("消息服务文件校验失败，请重新导入插件。");
  // Work installs every file read-only to other users and non-executable.
  // Preserve that verified tree, and stage only this build in a private temp dir.
  const dir = mkdtempSync(join(tmpdir(), "work-messages-"));
  const executable = join(
    dir,
    system === "windows" ? "messages.exe" : "messages",
  );
  const clear = () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may still have it mapped. */
    }
  };
  try {
    writeFileSync(executable, binary, { mode: 0o700, flag: "wx" });
    const child = spawn(executable, [], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    // Wait for the first service reply. On macOS the spawn event can fire
    // before the dynamic loader has opened the executable.
    if (system !== "windows") child.stdout.once("data", clear);
    child.once("close", clear);
    return child;
  } catch {
    clear();
    throw Error("无法启动插件内置的消息服务。");
  }
}

function responses() {
  const packets = new Map<
    string,
    { data: Buffer; panel: string; timer: NodeJS.Timeout }
  >();
  const step = 450 * 1024;
  function next(id: string, panel: string) {
    const item = packets.get(id);
    if (!item || panel !== item.panel)
      throw Error("这次读取已过期，请重新加载。");
    const part = item.data.subarray(0, step).toString("base64");
    item.data = item.data.subarray(step);
    if (!item.data.length) {
      clearTimeout(item.timer);
      packets.delete(id);
    }
    return { part, more: item.data.length ? id : "" };
  }
  return {
    pack(value: unknown, panel: string) {
      const data = Buffer.from(JSON.stringify(value ?? null));
      if (data.length <= step) return { value: value ?? null };
      if (packets.size >= 4 || data.length > 32 << 20)
        throw Error("暂时无法载入这么多记录，请缩小范围。");
      const id = randomUUID();
      const timer = setTimeout(() => packets.delete(id), 30000);
      timer.unref();
      packets.set(id, { data, panel, timer });
      return next(id, panel);
    },
    next,
  };
}

export async function activate(work: WorkerAPI) {
  if (!work.service || work.service.protocol !== 1 || !["execution.verification.read","execution.verification.decide","execution.verification.retry"].every(method=>work.host.has(method)))
    throw Error("Work MD Bot 需要 Work 插件接口 1.14.0");
  const child = startService();
  const output = responses();
  let sequence = 0;
  let closed = false;
  const pending = new Map<
    number,
    {
      finish: (message: any) => void;
      run: ReturnType<typeof AsyncLocalStorage.snapshot>;
    }
  >();
  const hostCalls = new Map<number, AbortController>();
  const send = (value: unknown) => {
    if (closed || !child.stdin.writable) throw Error("消息服务已退出");
    child.stdin.write(JSON.stringify(value) + "\n");
  };
  const fail = (
    error = Error("消息服务异常退出，请重新启动插件，已有任务将在重连后核对。"),
  ) => {
    if (closed) return;
    closed = true;
    for (const item of pending.values()) item.finish({ error: error.message });
    pending.clear();
    for (const call of hostCalls.values()) call.abort();
    work.log(error.message);
    process.exitCode = 1;
    setImmediate(() => process.exit(1));
  };
  child.on("error", fail);
  child.on("close", () => fail());
  child.stdin.on("error", fail);
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
    "line",
    (line) => {
      if (Buffer.byteLength(line) > 32 << 20)
        return fail(Error("消息服务响应超出限制"));
      let reply: any;
      try {
        reply = JSON.parse(line);
      } catch {
        return fail(Error("消息服务返回无效数据"));
      }
      if (reply.type === "cancel-host") {
        hostCalls.get(reply.id)?.abort();
        return;
      }
      if (reply.type === "host") {
        const parent = reply.requestId
          ? pending.get(reply.requestId)
          : undefined;
        if (reply.requestId && !parent) {
          send({ type: "answer", id: reply.id, error: "发起请求已取消" });
          return;
        }
        const controller = new AbortController();
        hostCalls.set(reply.id, controller);
        const invoke = async () => {
          try {
            const value = await work.host.call(reply.method, reply.params, {
              signal: controller.signal,
            });
            send({ type: "answer", id: reply.id, value });
          } catch (error) {
            if (!closed)
              send({
                type: "answer",
                id: reply.id,
                error: String((error as Error).message),
              });
          } finally {
            hostCalls.delete(reply.id);
          }
        };
        void (parent ? parent.run(invoke) : invoke());
        return;
      }
      if (reply.event) {
        if (reply.event === "messages.changed") {
          work.panels.post("messages.changed", {});
          void work.host
            .call("service.badge", { count: reply.unread ?? 0 })
            .catch((error) => work.log(String(error)));
          void work.host
            .call("service.presentation", {
              panel: "messages",
              allocate: !!reply.autoExpand,
            })
            .catch((error) => work.log(String(error)));
        } else if (reply.event === "service.error") work.log(reply.error);
        return;
      }
      pending.get(reply.id)?.finish(reply);
    },
  );
  function call(
    method: string,
    params?: unknown,
    options: { signal?: AbortSignal; windowId?: number } = {},
  ) {
    if (closed || options.signal?.aborted)
      return Promise.reject(Error("消息请求已取消"));
    const id = ++sequence;
    return new Promise<unknown>((resolve, reject) => {
      const abort = () => {
        try {
          send({ type: "cancel", id });
        } catch {}
        finish({ error: "消息请求已取消" });
      };
      const timeout = setTimeout(
        abort,
        method === "initialize" ? 120_000 : 140_000,
      );
      const finish = (reply: any) => {
        pending.delete(id);
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", abort);
        if (reply.error) reject(Error(reply.error));
        else resolve(reply.value);
      };
      pending.set(id, { finish, run: AsyncLocalStorage.snapshot() });
      options.signal?.addEventListener("abort", abort, { once: true });
      try {
        send({ id, method, params, windowId: options.windowId ?? -1 });
      } catch (error) {
        finish({ error: String((error as Error).message) });
      }
    });
  }
  const paths = (await work.host.call("service.paths")) as {
    dataDirectory: string;
  };
  await call("initialize", {
    dataDirectory: paths.dataDirectory,
    draining: work.service.draining ?? false,
  });
  work.service.onDrain(() => call("drain"));
  work.service.status(() => call("status") as Promise<{ active: number }>);
  work.panels.handle("messages.call", async (input, ctx) => {
    const value = await call("messages.call", input, {
      signal: ctx.signal,
      windowId: ctx.panel.windowId,
    });
    return output.pack(value, String(ctx.panel.windowId) + ":" + ctx.panel.id);
  });
  work.panels.handle("messages.chunk", (input, ctx) =>
    output.next(
      (input as { id: string }).id,
      String(ctx.panel.windowId) + ":" + ctx.panel.id,
    ),
  );
  await work.host.call("service.subscribe", { event: "execution.changed" });
  work.events.on("execution.changed", () => {
    void call("reconcile").catch((error) => work.log(String(error)));
  });
  return () => {
    closed = true;
    for (const call of hostCalls.values()) call.abort();
    child.stdin.end();
  };
}
