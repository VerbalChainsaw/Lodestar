// The native adapter and core use this exact dependency-free local sink.
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, readdir, lstat, open, rename, unlink, rmdir, realpath, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";

export const OPERATION_LOG_SEGMENT_BYTES = 128 * 1024;
export const MAX_RECORD_BYTES = 512;
export const CURRENT = "operations.jsonl", PREVIOUS = "operations.previous.jsonl";
export const operationHash = (value) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const ownerHost = operationHash(`${process.platform}:lodestar-log:${os.hostname()}`);
const OWNER = /^([0-9a-f]{32})\.([1-9][0-9]*)\.([0-9a-f-]{36})\.lock$/u;
// Same per-user application-data location as defaultDatabasePath; this
// dependency-free owner must also work when the entire core is unavailable.
export const logDirectory = (env) => {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const data = process.platform === "win32"
    ? (env.LOCALAPPDATA || path.join(env.USERPROFILE || home,"AppData","Local"))
    : process.platform === "darwin" ? path.join(home,"Library","Application Support")
      : env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home,".local","share");
  const dir=process.platform === "linux" ? path.join(data,"lodestar","operational-log") : path.join(data,"Lodestar","operational-log");
  if (!path.isAbsolute(dir) || process.platform === "win32" && dir.startsWith("\\") ||
      process.platform === "linux" && /^\/mnt\/[a-z](?:\/|$)/iu.test(dir)) throw new Error("non-native application-data directory");
  return dir;
};
export const enabled = (env) => env?.LODESTAR_OPERATION_LOG_DISABLE !== "1";

export function isPrivate(info, directory) {
  return (directory ? info.isDirectory() : info.isFile()) && !info.isSymbolicLink()
    && (process.platform === "win32" || ((info.mode & 0o077) === 0 && (typeof process.getuid !== "function" || info.uid === process.getuid())));
}
// Validate the physical filesystem before mkdir. XDG/HOME can name a
// symlink into WSL's Windows mount even when the spelling looks Linux-local.
async function assertNativeAncestor(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    let actual;
    try { actual = await realpath(at); }
    catch (error) {
      if (error?.code !== "ENOENT" || at === path.dirname(at)) throw error;
      continue;
    }
    if (process.platform === "win32" && actual.startsWith("\\"))
      throw new Error("non-native application-data directory");
    if (process.platform === "linux") {
      const type = Number((await statfs(actual)).type) >>> 0;
      if (/^\/mnt\/[a-z](?:\/|$)/iu.test(actual)
        || [0x01021997, 0x5346544e, 0xff534d42, 0xfe534d42, 0x6969, 0x4d44, 0x2011bab0].includes(type))
        throw new Error("non-native application-data filesystem");
    }
    return;
  }
}
export async function folder(dir, create) {
  await assertNativeAncestor(dir);
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!isPrivate(info, true)) throw new Error("unsafe log directory");
}
export async function regular(file) {
  try {
    const info = await lstat(file);
    if (!isPrivate(info, false)) throw new Error("unsafe log file");
    return info;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

// No global daemon or DB/state lock. A missed best-effort record under
// contention does not change the settled operation or hold application locks.
async function acquire(dir) {
  const lockDir = path.join(dir, "write.lock");
  const key = `${ownerHost}.${process.pid}.${randomUUID()}.lock`;
  const owned = path.join(lockDir, key);
  const removeEmpty = async () => { await rmdir(lockDir).catch(() => {}); };
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await mkdir(lockDir, { mode: 0o700 });
      try {
        const file = await open(owned, "wx", 0o600);
        await file.close();
        const names = await readdir(lockDir);
        if (names.length === 1 && names[0] === key) {
          return async () => { await unlink(owned).catch(() => {}); await removeEmpty(); };
        }
        await unlink(owned).catch(() => {});
        await removeEmpty();
      } catch (error) { await unlink(owned).catch(() => {}); await removeEmpty(); throw error; }
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const info = await lstat(lockDir).catch(() => null);
      if (!info) continue;
      if (!isPrivate(info, true)) throw new Error("unsafe log lock");
      const names = await readdir(lockDir).catch(() => []);
      const prior = names.length === 1 ? OWNER.exec(names[0]) : null;
      if (prior?.[1] === ownerHost) {
        try { process.kill(Number(prior[2]), 0); }
        catch (probe) {
          if (probe?.code === "ESRCH") {
            await unlink(path.join(lockDir, names[0])).catch(() => {});
            await removeEmpty();
            continue;
          }
        }
      }
      // A crash between mkdir and ownership publication leaves only an
      // empty directory. A slow publisher whose directory is removed cannot
      // append without its unique owner file and verified exclusive slot.
      if (!names.length && Date.now() - info.mtimeMs > 5000) { await removeEmpty(); continue; }
    }
    if (attempt < 3) await pause(5);
  }
  return null;
}

export async function writeOperationalRow(value, env) {
  if (!env || !enabled(env)) return false;
  try {
    const bytes = Buffer.from(JSON.stringify(value) + "\n", "utf8");
    if (bytes.length > MAX_RECORD_BYTES) return false;
    const dir = logDirectory(env);
    await folder(dir, true);
    const release = await acquire(dir);
    if (!release) return false;
    try {
      const file = path.join(dir, CURRENT), previous = path.join(dir, PREVIOUS);
      const before = await regular(file);
      if (before && before.size + bytes.length + 1 > OPERATION_LOG_SEGMENT_BYTES) {
        // Existing over-cap images are not adopted as a generation.
        if (before.size > OPERATION_LOG_SEGMENT_BYTES) return false;
        const old = await regular(previous);
        if (old && old.size > OPERATION_LOG_SEGMENT_BYTES) return false;
        if (old) await unlink(previous);
        await rename(file, previous);
      }
      const expected = await regular(file);
      const flags = constants.O_RDWR | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0)
        | (expected ? 0 : constants.O_CREAT | constants.O_EXCL);
      const handle = await open(file, flags, 0o600);
      try {
        const info = await handle.stat();
        if (!isPrivate(info, false) || (expected && (info.ino !== expected.ino || info.dev !== expected.dev))
          || info.size + bytes.length > OPERATION_LOG_SEGMENT_BYTES) return false;
        let payload=bytes;
        if(info.size>0){
          const tail=Buffer.alloc(1);
          const {bytesRead}=await handle.read(tail,0,1,info.size-1);
          if(bytesRead!==1) return false;
          // Keep interrupted bytes for diagnosis, but isolate them from the
          // next valid record rather than contaminating every subsequent read.
          if(tail[0]!==10) payload=Buffer.concat([Buffer.from("\n"),bytes]);
        }
        if(info.size+payload.length>OPERATION_LOG_SEGMENT_BYTES)return false;
        const write = await handle.write(payload, 0, payload.length, null);
        if (write.bytesWritten !== payload.length) {
          await handle.truncate(info.size).catch(() => {});
          return false;
        }
      } finally { await handle.close(); }
      return true;
    } finally { await release(); }
  } catch { return false; }
}

// Host fallback records use only a fixed, internal event category. They
// cannot receive user input, raw errors, commands, paths or environment data.
const HOST_EVENTS = Object.freeze({
  "hook.startup": "hook", "hook.compact": "hook", "hook.test_receipt": "hook", "hook.input": "hook",
  "native_hook.startup": "native_hook", "native_hook.compact": "native_hook", "native_hook.prompt": "native_hook",
  "native_hook.capture": "native_hook", "native_hook.input": "native_hook", "native_hook.delivery": "native_hook",
  "native_mcp.bind": "native_mcp", "native_mcp.call": "native_mcp", "native_mcp.transport": "native_mcp",
  "mcp_transport": "mcp",
});
export const HOST_OPERATION_NAMES=Object.freeze(Object.keys(HOST_EVENTS));
export const HOST_BOUNDARIES=Object.freeze(["hook","native_hook","native_mcp"]);
export async function recordHostFailure(operation, env, started, { inputRejected=false, delivery=false }={}) {
  if (!Object.hasOwn(HOST_EVENTS,operation)) return false;
  const exit = inputRejected ? 2 : delivery ? 5 : 1;
  return writeOperationalRow({v:1,at:new Date().toISOString(),correlation:operationHash(randomUUID()),
    boundary:HOST_EVENTS[operation],operation,outcome:inputRejected?"input_rejected":delivery?"storage_or_delivery_failure":"failure",
    exit_code:exit,code:inputRejected?"host_input_rejected":delivery?"host_delivery_failed":"host_fallback",
    fallback:inputRejected||delivery?"none":"host_continued",elapsed_ms:Math.max(0,Math.min(86_400_000,Math.round(performance.now()-started)))},env);
}
