import assert from "node:assert/strict";
import { test } from "node:test";
import { createMessagesClient } from "../ui/client.ts";

test("large responses decode bounded chunks and preserve request cancellation", async () => {
  const value = { message: "消息😀".repeat(4000) };
  const bytes = Buffer.from(JSON.stringify(value));
  const signal = new AbortController().signal;
  let calls = 0;
  const client = createMessagesClient({
    plugin: {
      async request(name, input, options) {
        assert.equal(options.signal, signal);
        calls++;
        if (name === "messages.call") {
          assert.equal(input.method, "ReadDelivery");
          return {
            part: bytes.subarray(0, 10001).toString("base64"),
            more: "chunk",
          };
        }
        assert.equal(input.id, "chunk");
        return { part: bytes.subarray(10001).toString("base64"), more: "" };
      },
    },
  });
  assert.deepEqual(
    await client.readDelivery.with({ signal })({
      runId: "r",
      taskId: "t",
      dispatchId: "d",
    }),
    value,
  );
  assert.equal(calls, 2);
});

test("worker rejects ambiguous chunks instead of treating them as an empty success", async () => {
  const client = createMessagesClient({
    plugin: {
      async request() {
        throw Error("已取消");
      },
    },
  });
  await assert.rejects(client.unread(), /已取消/);
});
