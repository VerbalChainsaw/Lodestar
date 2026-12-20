// Dual-stack MCP 2026-07-28 stdio for Codex. Existing legacy sessions keep their ordinary path.
const PROTOCOL = "2026-07-28";
const PROTOCOL_KEY = "io.modelcontextprotocol/protocolVersion";
const LEASE = "codex/connectionLease";
const LEASE_CAPABILITY = "codex/connection-lease";
const validLease = (value) => typeof value === "string"
  && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value);
const complete = (body = {}) => ({ resultType: "complete", ...body });
const cached = (body) => complete({ ttlMs: 0, cacheScope: "private", ...body });

export function makeModernTransport(serverInfo, reply, catalog, execute, onFailure) {
  const leases = new Map(), pending = new Map(), jobs = new Set();
  let discovered = false, modernActive = false;
  const fail = (id, message, code = -32602) => reply(id, null, new Error(message), code);
  const persistJob = (promise) => {
    jobs.add(promise);
    promise.then(() => jobs.delete(promise), (error) => { jobs.delete(promise); onFailure(error); });
  };
  const track = (dispatch) => persistJob(Promise.resolve().then(dispatch));

  function handle(message) {
    const { id, method, params = {} } = message;
    const meta = params._meta ?? {};
    if (method === "server/discover" && id !== undefined) {
      discovered = true;
      track(() => reply(id, cached({
        supportedVersions: [PROTOCOL],
        capabilities: { tools: {}, extensions: { [LEASE_CAPABILITY]: {} } },
        _meta: { "io.modelcontextprotocol/serverInfo": serverInfo() },
      })));
      return true;
    }
    if (!discovered) return false;
    if (meta[PROTOCOL_KEY] !== PROTOCOL && method !== "notifications/cancelled") {
      // A legacy client may have probed discovery. Once the host actually
      // selects modern transport, only its negotiated metadata can route calls.
      if (modernActive && id !== undefined) track(() => fail(id, "Missing negotiated Codex protocol metadata"));
      return modernActive;
    }
    if (meta[PROTOCOL_KEY] === PROTOCOL) modernActive = true;
    if (method === "notifications/cancelled" && id === undefined) {
      pending.get(params.requestId)?.controller.abort();
      return true;
    }
    if (id === undefined) return true;
    if (method === "codex/connection/open") {
      const { leaseId } = params;
      if (!validLease(leaseId) || leases.has(leaseId)) track(() => fail(id, "Invalid or already open Codex lease"));
      else {
        leases.set(leaseId, { thread: undefined, operations: new Set() });
        track(() => reply(id, complete()));
      }
      return true;
    }
    if (method === "codex/connection/release") {
      const lease = leases.get(params.leaseId);
      if (!lease) track(() => fail(id, "Unknown Codex lease"));
      else {
        leases.delete(params.leaseId);
        for (const operation of lease.operations) operation.controller.abort();
        track(async () => {
          await Promise.allSettled([...lease.operations].map((operation) => operation.done));
          await reply(id, complete());
        });
      }
      return true;
    }
    if (method === "ping") track(() => reply(id, complete()));
    else if (method === "tools/list") track(async () => reply(id, cached({ tools: await catalog() })));
    else if (method === "resources/list") track(() => reply(id, cached({ resources: [] })));
    else if (method === "resources/templates/list") track(() => reply(id, cached({ resourceTemplates: [] })));
    else if (method === "tools/call") {
      const lease = leases.get(meta[LEASE]), thread = meta.threadId;
      if (!lease || typeof thread !== "string" || !thread.length || thread.length > 256
          || lease.thread !== undefined && lease.thread !== thread || pending.has(id)) {
        track(() => fail(id, "Missing or mismatched host-owned Codex lease/thread"));
        return true;
      }
      lease.thread = thread;
      const operation = { controller: new AbortController() };
      const { signal } = operation.controller;
      lease.operations.add(operation);
      pending.set(id, operation);
      operation.done = Promise.resolve().then(async () => {
        try {
          signal.throwIfAborted();
          const result = await execute(params, { expectedSessionId: thread, signal });
          if (!signal.aborted) await reply(id, complete(result));
        } catch (error) {
          if (error?.mcpOutput) throw error;
          if (signal.aborted) return;
          if (error?.toolResult || error?.envelope) {
            const result = error.toolResult ?? error.envelope;
            await reply(id, complete({ content: [{ type: "text", text: JSON.stringify(result) }],
              structuredContent: result, isError: true }));
          } else await reply(id, null, error);
        } finally {
          pending.delete(id);
          lease.operations.delete(operation);
        }
      });
      persistJob(operation.done);
    } else track(() => fail(id, `Method not found: ${method}`, -32601));
    return true;
  }

  return {
    handle,
    async close() {
      for (const { controller } of pending.values()) controller.abort();
      await Promise.allSettled([...jobs]);
    },
  };
}
