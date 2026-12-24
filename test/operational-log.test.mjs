import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { defaultDatabasePath } from "../src/paths.mjs";
import { OPERATION_LOG_SEGMENT_BYTES } from "../src/operational-log.mjs";

const root = fileURLToPath(new URL("../",import.meta.url));
const entry=path.join(root,"lodestar.mjs"), mcp=path.join(root,"codex-plugin","scripts","lodestar-mcp.mjs");
const privateText="PRIVATE_NOTE_OUTPUT_OR_QUERY_32948";
async function fixture(t) {
  const home=await mkdtemp(path.join(os.tmpdir(),"lodestar-operational-log-"));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const project=path.join(home,"PRIVATE_PROJECT_PATH");await mkdir(project);
  const database=path.join(home,"scratch.db");
  const env={...process.env,HOME:home,USERPROFILE:home,LOCALAPPDATA:home,XDG_DATA_HOME:home,XDG_CONFIG_HOME:path.join(home,"config"),
    CODEX_HOME:path.join(home,"codex"),CLAUDE_CONFIG_DIR:path.join(home,"claude"),HERMES_HOME:path.join(home,"hermes"),
    OPENCODE_CONFIG_DIR:path.join(home,"opencode"),LODESTAR_DB:database,LODESTAR_OPERATION_LOG_DISABLE:"0",
    LODESTAR_OPERATION_TRACE:"",LODESTAR_NODE:process.execPath,LODESTAR_ENTRY:entry,
    CODEX_THREAD_ID:"",CODEX_SESSION_ID:"",CLAUDE_SESSION_ID:"",CLAUDE_CODE_SESSION_ID:"PRIVATE_SESSION_ID",OPENCODE_SESSION_ID:""};
  const dir=path.join(path.dirname(defaultDatabasePath({env,home})),"operational-log");
  const raw=(args,overrides={})=>spawnSync(process.execPath,[entry,...args],{
    encoding:"utf8",cwd:project,env:{...env,...overrides},windowsHide:true,timeout:30_000});
  const ok=(...args)=>{const r=raw(args);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  return {home,project,database,env,dir,raw,ok};
}
test("actual CLI logs classified failure, setup, save replay and explicit read/export without private content",async(t)=>{
  const f=await fixture(t);
  assert.equal(f.ok("recovery","log").data.available,false);
  let r=f.raw(["unknown_PRIVATE_COMMAND",privateText]);assert.equal(r.status,2);
  assert.equal(JSON.parse(r.stderr).error.code,"unknown_command");
  r=f.raw(["doctor","--quick"]);assert.equal(r.status,3);
  assert.equal(JSON.parse(r.stderr).error.code,"database_not_found");
  assert.equal(f.ok("init").revision,0);
  const setup=f.raw(["setup","--home",f.home,"--target","codex"]);
  assert.ok([0,4].includes(setup.status),setup.stderr);assert.equal(JSON.parse(setup.stdout).operation,"setup");
  const args=["next",privateText,"--cwd",f.project,"--request-id","PRIVATE_REQUEST_ID","--json"];
  const first=f.ok(...args), second=f.ok(...args);
  assert.equal(first.revision,second.revision);
  assert.equal(second.data.replayed,true);
  const file=path.join(f.dir,"operations.jsonl"), bytes=await readFile(file);
  const rows=f.ok("recovery","log","--limit","2000").data.records;
  assert.equal(rows.filter(x=>x.operation==="next").length,2);
  assert.ok(rows.some(x=>x.operation==="next"&&x.fallback==="receipt_replay"&&x.exit_code===0));
  assert.ok(rows.some(x=>x.operation==="doctor"&&x.code==="database_not_found"&&x.exit_code===3));
  assert.ok(rows.some(x=>x.operation==="unknown"&&x.outcome==="input_rejected"));
  assert.ok(rows.some(x=>x.operation==="setup.plan"));
  assert.equal(rows.every(x=>/^[0-9a-f]{32}$/u.test(x.correlation)&&Number.isInteger(x.elapsed_ms)),true);
  assert.doesNotMatch(bytes.toString(),/PRIVATE_(NOTE|PROJECT|COMMAND|REQUEST|SESSION)/u);
  assert.ok(!bytes.toString().includes(f.home));
  const exportPath=path.join(f.home,"export.json");
  const receipt=f.ok("recovery","log","--limit","2000","--output",exportPath).data.output_file;
  const exported=await readFile(exportPath);
  assert.equal(createHash("sha256").update(exported).digest("hex"),receipt.sha256);
  assert.deepEqual(JSON.parse(exported).data.records,rows);
  assert.deepEqual(await readFile(file),bytes,"read/export modified the diagnostic log");
  const disabled=f.raw(["version"],{LODESTAR_OPERATION_LOG_DISABLE:"1"});assert.equal(disabled.status,0);
  assert.deepEqual(await readFile(file),bytes,"disabled logging wrote a record");
});
test("a failed operational-log path cannot replace successful save or its exit status", async(t)=>{
  const f=await fixture(t);
  await mkdir(path.dirname(f.dir),{recursive:true,mode:0o700});
  await writeFile(f.dir,"foreign-data-do-not-touch");
  assert.equal(f.ok("init").revision,0);
  const saved=f.ok("next",privateText,"--cwd",f.project,"--request-id","fault-save","--json");
  const replay=f.ok("next",privateText,"--cwd",f.project,"--request-id","fault-save","--json");
  assert.equal(saved.revision,replay.revision);
  assert.equal(replay.data.replayed,true);
  assert.equal(await readFile(f.dir,"utf8"),"foreign-data-do-not-touch");
  const result=f.raw(["recovery","log"]);
  assert.equal(result.status,5);assert.equal(result.stdout,"");
  assert.equal(JSON.parse(result.stderr).error.code,"operational_log_unreadable");
});
test("actual CLI rotation keeps two capped generations and preserves unrelated files", async(t)=>{
  const f=await fixture(t);
  f.ok("version");
  const current=path.join(f.dir,"operations.jsonl"),prev=path.join(f.dir,"operations.previous.jsonl");
  const sample=(await readFile(current,"utf8")).trimEnd()+"\n";
  const fill=Buffer.from(sample.repeat(Math.floor(OPERATION_LOG_SEGMENT_BYTES/Buffer.byteLength(sample))),"utf8");
  await writeFile(current,fill);
  const unrelated=path.join(f.dir,"unrelated.txt");await writeFile(unrelated,"preserve");
  f.ok("version");
  assert.deepEqual(await readFile(prev),fill);
  assert.ok((await stat(current)).size<OPERATION_LOG_SEGMENT_BYTES);
  const sample2=(await readFile(current,"utf8")).trimEnd()+"\n";
  const fill2=Buffer.from(sample2.repeat(Math.floor(OPERATION_LOG_SEGMENT_BYTES/Buffer.byteLength(sample2))),"utf8");
  await writeFile(current,fill2);f.ok("version");
  assert.deepEqual(await readFile(prev),fill2,"older generation not replaced");
  assert.ok((await stat(current)).size+(await stat(prev)).size<=OPERATION_LOG_SEGMENT_BYTES*2);
  assert.equal(await readFile(unrelated,"utf8"),"preserve");
  assert.equal(f.ok("recovery","log","--limit","1").data.more,true);
  assert.equal(f.ok("recovery","log","--limit","2000").data.rejected_records,0);
  assert.deepEqual((await readdir(f.dir)).sort(),["operations.jsonl","operations.previous.jsonl","unrelated.txt"].sort());
});
test("MCP JSON framing remains intact with a correlated core call and an adapter rejection", async(t)=>{
  const f=await fixture(t);f.ok("init");
  const messages=[
    {jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"fixture",version:"1"}}},
    {jsonrpc:"2.0",method:"notifications/initialized"},
    {jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"lodestar_read",arguments:{operation:"doctor",arguments:["--quick"]}}},
    {jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"lodestar_read",arguments:{operation:"PRIVATE_UNKNOWN_MCP_COMMAND",arguments:[privateText]}}},
    {jsonrpc:"2.0",id:4,method:"tools/call",params:{name:"lodestar_read",arguments:{operation:"skills.verify",arguments:["--home",f.home,"--target","codex"]}}},
    {jsonrpc:"2.0",id:5,method:"tools/call",params:{name:"lodestar_mutate",arguments:{operation:"put",request:{v:4,request_id:"log-contract-probe",write_basis:{},input:{}}}}},
  ];
  const result=spawnSync(process.execPath,[mcp],{encoding:"utf8",cwd:f.project,env:f.env,windowsHide:true,
    input:messages.map(m=>JSON.stringify(m)).join("\n")+"\n",timeout:30_000});
  assert.equal(result.status,0,result.stderr);
  const replies=result.stdout.trim().split(/\r?\n/u).map(line=>JSON.parse(line));
  assert.equal(replies.find(r=>r.id===2)?.result?.isError??false,false);
  const failure=replies.find(r=>r.id===3);assert.ok(failure.error||failure.result?.isError===true);
  const rows=f.ok("recovery","log","--limit","2000").data.records;
  const core=rows.find(r=>r.boundary==="cli"&&r.operation==="doctor"&&r.exit_code===0);
  const adapter=rows.find(r=>r.boundary==="mcp"&&r.operation==="doctor"&&r.exit_code===0);
  for(const [operation,status] of [["skills.verify",4],["put",2]]){
    const cli=rows.find(r=>r.boundary==="cli" && r.operation===operation && r.exit_code===status);
    assert.ok(cli,operation);
    assert.ok(rows.some(r=>r.boundary==="mcp" && r.correlation===cli.correlation && r.exit_code===status),operation);
  }
  assert.ok(core&&adapter,"missing core and adapter operation rows");assert.equal(core.correlation,adapter.correlation);
  assert.ok(rows.some(r=>r.boundary==="mcp"&&r.outcome==="input_rejected"&&r.operation==="unknown"));
  const bytes=await readFile(path.join(f.dir,"operations.jsonl"),"utf8");
  assert.doesNotMatch(bytes,/PRIVATE_/u);
});
test("partial record and a killed writer are recoverable without dropping the next valid outcome",async(t)=>{
  const f=await fixture(t);
  f.ok("version");
  const current=path.join(f.dir,"operations.jsonl");
  const before=await readFile(current);
  await writeFile(current,Buffer.concat([before,Buffer.from('{"PRIVATE_PARTIAL_RECORD":"unfinished')]));
  const lock=path.join(f.dir,"write.lock");
  await mkdir(lock,{mode:0o700});
  const dead=spawnSync(process.execPath,["-e","process.exit(0)"],{encoding:"utf8"});
  assert.ok(dead.pid);
  const host=createHash("sha256").update(`${process.platform}:lodestar-log:${os.hostname()}`).digest("hex").slice(0,32);
  await writeFile(path.join(lock,`${host}.${dead.pid}.00000000-0000-4000-8000-000000000001.lock`),"",{mode:0o600});
  f.ok("version");
  const read=f.ok("recovery","log","--limit","2000").data;
  assert.equal(read.records.filter(row=>row.operation==="version").length,2);
  assert.equal(read.rejected_records,1);assert.doesNotMatch(JSON.stringify(read),/PRIVATE_PARTIAL_RECORD/u);
  assert.ok(!(await readdir(f.dir)).includes("write.lock"));
});

function rpcCall(id,name,args={}) {return {jsonrpc:"2.0",id,method:"tools/call",params:{name,arguments:args}};}
function runRpc(script, f, messages, overrides={}) {
  const res=spawnSync(process.execPath,[script],{encoding:"utf8",cwd:f.project,env:{...f.env,PLUGIN_DATA:path.join(f.home,"plugin"),...overrides},
    windowsHide:true,input:messages.map(m=>JSON.stringify(m)).join("\n")+"\n",timeout:30_000,maxBuffer:4*1024*1024});
  assert.equal(res.status,0,res.stderr||res.error?.message);
  return res.stdout.trim().split(/\r?\n/u).filter(Boolean).map(JSON.parse);
}
test("generic and native MCP reject invalid, conflicting, duplicate and huge operation inputs before creating or mutating a store",async(t)=>{
  for(const script of [mcp,path.join(root,"native-codex/scripts/lodestar-mcp.mjs")]){
    const f=await fixture(t), q=(id,args)=>rpcCall(id,"lodestar_quick",{command:"note",cwd:f.project,arguments:[privateText],...args});
    const invalid=[
      q(1,{request_id:null}),q(2,{request_id:1}),q(3,{request_id:""}),q(4,{request_id:"   "}),
      q(5,{request_id:"declared",arguments:[privateText,"--request-id","other"]}),
      q(6,{request_id:"declared",arguments:[privateText,"--request-id=other"]}),
      q(7,{arguments:[privateText,"--request-id","a","--request-id=b"]}),
      q(8,{arguments:[privateText,"--request-id"]}),
      rpcCall(9,"lodestar_describe",{full:"false"}),
      rpcCall(10,"lodestar_read",{operation:"PRIVATE_X".repeat(5000)}),
    ];
    const failed=runRpc(script,f,invalid);
    assert.equal(failed.length,invalid.length);
    for(const resp of failed){
      assert.equal(resp.error?.code,-32000,JSON.stringify(resp).slice(0,500));
      assert.match(resp.error?.data?.code??"",/invalid_input|unknown_operation/u);
      assert.ok(JSON.stringify(resp).length<1500,"unbounded invalid op response");
    }
    await assert.rejects(stat(f.database),{code:"ENOENT"},"invalid tool calls created a DB");
    const passed=runRpc(script,f,[
      q(1,{request_id:"same",arguments:[privateText,"--request-id=same"]}),
      q(2,{request_id:"same",arguments:[privateText,"--request-id","same"]}),
      q(3,{arguments:["literal-body","--","--request-id","literal"]}),
      q(4,{arguments:["inline-legacy","--request-id=legacy"]}),
      q(5,{arguments:["inline-legacy","--request-id","legacy"]}),
    ]);
    assert.equal(passed.length,5);
    assert.ok(passed.every(row=>!row.error&&!row.result?.isError),JSON.stringify(passed).slice(0,1000));
    assert.match(JSON.stringify(passed.find(r=>r.id===2)),/Already saved/u);
    assert.match(JSON.stringify(passed.find(r=>r.id===5)),/Already saved/u);
    assert.equal((await stat(f.database)).isFile(),true);
  }
});
test("generic and native hook startup fallback and native MCP missing binding persist only classified records",async(t)=>{
  const f=await fixture(t);
  const missing=path.join(f.home,"does-not-exist-node");
  const env={...f.env,LODESTAR_NODE:missing,PLUGIN_DATA:path.join(f.home,"plugin")};
  const input=JSON.stringify({hook_event_name:"SessionStart",source:"startup",session_id:"PRIVATE_SESSION",cwd:f.project});
  for(const script of [path.join(root,"hosts/session-hook.mjs"),path.join(root,"native-codex/scripts/lodestar-hook.mjs")]){
    const result=spawnSync(process.execPath,[script],{cwd:f.project,env,input,encoding:"utf8",timeout:30_000,windowsHide:true});
    assert.equal(result.status,0,result.stderr);assert.ok(JSON.parse(result.stdout));
  }
  // Runtime-binding verification fails when the selected entry's MCP module
  // is absent. Native diagnostic tool itself must stay available.
  const badEntry=path.join(f.home,"bad-core","lodestar.mjs");await mkdir(path.dirname(badEntry),{recursive:true});await writeFile(badEntry,"// fixture");
  const result=runRpc(path.join(root,"native-codex/scripts/lodestar-mcp.mjs"),f,
    [rpcCall(1,"lodestar_runtime_status")],{LODESTAR_ENTRY:badEntry});
  assert.equal(result[0].result.structuredContent.state,"degraded");
  const record=f.ok("recovery","log","--limit","2000").data.records;
  assert.ok(record.some(r=>r.operation==="hook.startup"&&r.boundary==="hook"));
  assert.ok(record.some(r=>r.operation==="native_hook.startup"&&r.boundary==="native_hook"));
  assert.ok(record.some(r=>r.operation==="native_mcp.bind"&&r.boundary==="native_mcp"));
  assert.doesNotMatch(JSON.stringify(record),/PRIVATE_|does-not-exist-node|bad-core/u);
});
