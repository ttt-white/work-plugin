import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activate } from "../src/worker.mjs";

test("packaged Go service migrates, shares windows and drains without losing read/answer entry points", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "messages-integration-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const handlers = new Map(),
    events = [];
  let drain, status;
  const dispose = await activate({
    service: {
      protocol: 1,
      onDrain(fn) {
        drain = fn;
      },
      status(fn) {
        status = fn;
      },
    },
    host: {
      async call(method, params) {
        if (method === "service.paths") return { dataDirectory: dir };
        if (method === "service.migrate") return { directory: dir };
        if (method === "execution.catalog") return { projects: [], models: [] };
        if (method === "execution.changes") return { rows: [], after: "" };
        if (method === "execution.topicTasks")
          return { tasks: [], more: false };
        if (method === "plugins.queries") return [];
        if (method.startsWith("service.")) return true;
        throw Error("unexpected host call " + method);
      },
    },
    panels: {
      handle(name, fn) {
        handlers.set(name, fn);
      },
      post(event, data) {
        events.push({ event, data });
      },
    },
    events: { on() {} },
    log(message) {
      t.diagnostic(message);
    },
  });
  t.after(dispose);
  const call = async (method, args = [], windowId = 1) => {
    const response = await handlers.get("messages.call")(
      { method, args },
      {
        panel: { id: "messages", windowId },
        signal: new AbortController().signal,
      },
    );
    return response.value;
  };
  const list = await call("ListConversations", [""]);
  assert.ok(list.profiles.length);
  await call("CreateBotCard", [
    "dm_work",
    "card-1",
    { kind: "collect", title: "保留跨窗口卡片" },
  ]);
  const [first, second] = await Promise.all([
    call("ReadTopic", ["dm_work", 0], 1),
    call("ReadTopic", ["dm_work", 0], 2),
  ]);
  assert.equal(first.messages[0].seq, second.messages[0].seq);
  assert.equal(first.messages[0].card.spec.title, "保留跨窗口卡片");
  const unread = await call("Unread");
  await call("MarkRead", ["dm_work", first.messages.at(-1).seq], 2);
  assert.ok((await call("Unread")) <= unread);
  await drain("disable");
  assert.equal((await status()).draining, true);
  await assert.rejects(
    call("CreateBotCard", [
      "dm_work",
      "card-2",
      { kind: "follow", title: "拒绝新写入" },
    ]),
    /停用/,
  );
  const entries = await call("ReadBotInbox", [false, 0]);
  assert.ok(entries.entries.length);
  await call("RespondToCard", [
    {
      topicId: "dm_work",
      seq: first.messages[0].seq,
      revision: 1,
      requestId: "close",
      action: "close",
      answer: {},
    },
  ]);
  assert.equal(
    (await call("ReadTopic", ["dm_work", 0])).messages[0].card.state,
    "closed",
  );
  assert.equal((await status()).active, 0);
  assert.ok(events.length);
});
