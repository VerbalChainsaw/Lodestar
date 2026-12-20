import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as dispatch } from "node:timers/promises";
import { makeModernTransport } from "../scripts/modern-stdio.mjs";

test("modern shared stdio keeps different host leases isolated and releases only its own work", async () => {
  const idA = randomUUID(), idB = randomUUID(), replies = new Map();
  const never = new Promise(() => {});
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
  let workerACancelled = false, workerBCalled = false;
  const transport = makeModernTransport(() => ({ name: "lodestar", version: "test" }),
    async (id, result, error, code) => replies.set(id, { result, error: error?.message, code }),
    async () => [], async ({ arguments: { marker } }, { expectedSessionId, signal }) => {
      if (marker === "blocked") {
        await Promise.race([never, new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }))]);
        workerACancelled = signal.aborted && expectedSessionId === "A";
        signal.throwIfAborted();
      }
      workerBCalled ||= expectedSessionId === "B";
      return { marker, thread: expectedSessionId };
    }, (error) => { throw error; });
  const send = (id, method, params = {}) => transport.handle({ id, method, params: { _meta: meta, ...params } });
  const tool = (id, thread, lease, marker) => send(id, "tools/call", {
    arguments: { marker }, _meta: { ...meta, threadId: thread, "codex/connectionLease": lease },
  });
  assert.equal(transport.handle({ id: -1, method: "initialize", params: {} }), false);
  send(1, "server/discover"); send(2, "codex/connection/open", { leaseId: idA });
  send(3, "codex/connection/open", { leaseId: idB });
  assert.equal(transport.handle({ id: 11, method: "tools/call", params: {} }), true);
  tool(4, "A", idA, "blocked"); tool(5, "B", idA, "cross"); tool(6, "B", idB, "pass");
  await dispatch();
  assert.deepEqual(replies.get(1).result.supportedVersions, ["2026-07-28"]);
  assert.match(replies.get(5).error, /mismatched host-owned/);
  assert.match(replies.get(11).error, /Missing negotiated Codex protocol metadata/);
  assert.deepEqual(replies.get(6).result, { resultType: "complete", marker: "pass", thread: "B" });
  assert.equal(workerBCalled, true);
  assert.equal(workerACancelled, false);
  assert.equal(replies.has(4), false);
  send(7, "codex/connection/release", { leaseId: idA });
  await dispatch();
  assert.equal(workerACancelled, true);
  assert.equal(replies.get(7).result.resultType, "complete");
  tool(8, "A", idA, "late"); tool(9, "B", idB, "still running");
  await dispatch();
  assert.match(replies.get(8).error, /mismatched host-owned/);
  assert.equal(replies.get(9).result.marker, "still running");
  send(10, "codex/connection/release", { leaseId: idB });
  await transport.close();
  assert.equal(replies.get(10).result.resultType, "complete");
});
