import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {gzipSync} from 'node:zlib';
import {createHash,randomBytes} from 'node:crypto';
import {fixture} from './helpers/contract.mjs';
import {openWriteDatabase,admittedTransaction,readMetadata} from '../src/database.mjs';
import {decodeReceiptStorage,archivedReceiptHeader} from '../src/receipt-storage.mjs';
import {putRecord,inspectMutationReceipt,mutate} from '../src/records.mjs';
import {prepareCandidate,prepareInlineCandidate} from '../src/settled-retention.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v));
const verifier=fileURLToPath(new URL('../tools/verify-settled-archives.py',import.meta.url));
async function setup(t){
  const f=await fixture(t),config=path.join(f.root,'interface.json'); write(config,{runtime:{database:f.database}});
  const batch=path.join(f.root,'receipt-archives','fixture'),proofFile=path.join(f.root,'proof.json');
  fs.mkdirSync(batch,{recursive:true});
  const db=await openWriteDatabase(f.database),saved=[],entries=[];
  try{
    for(let n=1;n<=2;n++){
      const id='test-asset-'+n,req=await f.request({mode:'create',record:{id,name:id,kind:'knowledge',scope:'global',availability:'known',data:{note:'Useful current state '+n},aliases:[],links:[],sources:[]}},[{kind:'record',id}]);
      const result=putRecord(db,req);const row=db.prepare('SELECT * FROM records WHERE id=?').get(result.receipt_id);
      const raw=decodeReceiptStorage(row.content_json,{id:row.id});const meta=readMetadata(db);
      const folder=path.join(batch,'segment-'+String(n).padStart(4,'0'));fs.mkdirSync(folder);
      const temp=path.join(f.root,'image-'+n+'.db'),image=new DatabaseSync(temp);
      image.exec('CREATE TABLE metadata(key,value);CREATE TABLE records(id,type,name,scope,content_json,created_at,updated_at)');
      for(const [k,v] of Object.entries(meta))image.prepare('INSERT INTO metadata VALUES(?,?)').run(k,v);
      image.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?)').run(row.id,row.type,row.name,row.scope,raw,row.created_at,row.updated_at);
      image.close();const contents=fs.readFileSync(temp),gz=gzipSync(contents);
      const archive=path.join(folder,'snapshot.db.gz'),manifest=path.join(folder,'manifest.json');fs.writeFileSync(archive,gz);
      write(manifest,{format:'isolated-lean-candidate-v1',archive,archive_bytes:gz.length,snapshot_bytes:contents.length,archive_sha256:sha(gz),snapshot_sha256:sha(contents),snapshot_metadata:meta});
      const header=archivedReceiptHeader(raw,row.id,manifest,sha(gz));
      admittedTransaction(db,()=>db.prepare('UPDATE records SET content_json=? WHERE id=?').run(header,row.id));
      entries.push({id:row.id,header,source_sha256:sha(row.content_json)});
      saved.push({row,req,manifest,archive,id:row.id,raw});
    }
    write(path.join(batch,'index.json'),{metadata:readMetadata(db),entries});
  }finally{db.close();}
  const runProof=(file=proofFile)=>spawnSync(process.platform==='win32'?'python':'python3',
    [verifier,'--source',f.database,'--batch',batch,'--scratch',f.root,'--output',file,'--max-compressed','20971520','--max-decoded','20971520'],{encoding:'utf8'});
  const run=runProof();assert.equal(run.status,0,run.stderr);
  const opts={source:f.database,config,batch,proofFile,proofSha256:sha(fs.readFileSync(proofFile))};return{...f,batch,opts,saved,runProof};
}
test('candidate, exact replay, changed request, old backup marker and pending group',async t=>{
  const f=await setup(t);const [a,b]=f.saved;
  const folder=path.join(f.root,'cli-pending','held');fs.mkdirSync(folder,{recursive:true});
  write(path.join(folder,'request.json'),b.req);write(path.join(folder,'context.json'),{database:f.database});
  const before=await prepareCandidate(f.opts);assert.equal(before.eligible_receipts,1);assert.equal(before.held.length,1);
  const res=await prepareCandidate({...f.opts,destination:path.join(f.root,'candidate-one')});
  assert.equal(res.integrity,'ok');assert.equal(res.plan_sha256,before.plan_sha256);assert.equal(res.bytes_reclaimed,0);
  const old=await openWriteDatabase(f.database),staged=await openWriteDatabase(res.candidate);
  try{
    // Reproduce an actual old backup pointer after its payload is retired.
    const header=JSON.parse(old.prepare('SELECT content_json FROM records WHERE id=?').get(a.id).content_json);
    const original=JSON.parse(a.raw);const mark={format:'lodestar-settled-segment-v1',archive_sha256:header._lodestar_storage.archive_sha256,
      members:{[a.id]:{revision:original.value.committed_revision,raw_sha256:header._lodestar_storage.raw_sha256,payload_sha256:original.value.payload_sha256}}};
    write(a.manifest,mark);fs.unlinkSync(a.archive);
    for(const db of [old,staged]){
      assert.equal(inspectMutationReceipt(db,'put',a.req).state,'retired_confirmed');
      assert.equal(inspectMutationReceipt(db,'put',{...a.req,input:{changed:true}}).state,'mismatch');
      const rev=readMetadata(db).database_revision;
      assert.throws(()=>putRecord(db,a.req),e=>e.code==='receipt_retired'&&!e.message.includes('corrupt'));
      assert.equal(readMetadata(db).database_revision,rev);
      assert.equal(JSON.parse(db.prepare("SELECT content_json FROM records WHERE id='test-asset-1'").get().content_json).value.note,'Useful current state 1');
    }
    assert(fs.existsSync(b.archive));assert.equal(JSON.parse(staged.prepare('SELECT content_json FROM records WHERE id=?').get(b.id).content_json)._lodestar_storage.codec,'archive');
    delete mark.members[a.id];write(a.manifest,mark);assert.throws(()=>putRecord(old,a.req),{code:'database_integrity'});
  }finally{staged.close();old.close();}
});
test('stale revision, altered verifier output, foreign IDs, wrong file binding and unidentifiable journals cannot stage',async t=>{
  const f=await setup(t);const proof=JSON.parse(fs.readFileSync(f.opts.proofFile)),a=f.saved[0];
  await assert.rejects(prepareCandidate({...f.opts,proofSha256:'0'.repeat(64)}),/hash mismatch/);
  const p=path.join(f.root,'foreign.json');proof.segments[0].members[0].id='mutation-receipt:'+'7'.repeat(64);write(p,proof);
  await assert.rejects(prepareCandidate({...f.opts,proofFile:p,proofSha256:sha(fs.readFileSync(p))}),/Unverified live pointer/);
  const j=path.join(f.root,'cli-pending','bad');fs.mkdirSync(j,{recursive:true});
  await assert.rejects(prepareCandidate(f.opts),/Unidentifiable journal/);fs.rmdirSync(j);
  const manifest=JSON.parse(fs.readFileSync(a.manifest));manifest.archive=path.join(f.root,'not-this-segment.gz');write(a.manifest,manifest);
  assert.notEqual(f.runProof(path.join(f.root,'badproof.json')).status,0);
  await assert.rejects(prepareCandidate(f.opts),/Segment manifest changed/);
  await f.create('new-record','knowledge',{ok:true});await assert.rejects(prepareCandidate(f.opts),/revision changed/);
});


test('future maintenance distills old inline work without building new archives; hot and referenced rows remain', async t=>{
  const f=await fixture(t),config=path.join(f.root,'interface.json');write(config,{runtime:{database:f.database}});
  const req=await f.request({intent:'fixture'},[]),db=await openWriteDatabase(f.database),old=[];
  try{
    for(let n=0;n<258;n++){
      const r={...req,request_id:'inline-fixture-'+n};
      const saved=mutate(db,'fixture',r,()=>({data:{pad:n<2?randomBytes(16384).toString('hex'):'hot'}}));
      if(n<2){old.push({r,id:saved.receipt_id});admittedTransaction(db,()=>db.prepare('UPDATE records SET updated_at=? WHERE id=?').run('2020-01-02T00:00:00.000Z',saved.receipt_id));}
    }
  }finally{db.close();}
  const j=path.join(f.root,'cli-pending','held');fs.mkdirSync(j,{recursive:true});write(path.join(j,'request.json'),old[1].r);
  const options={source:f.database,config};
  const report=await prepareInlineCandidate(options);assert.equal(report.eligible_receipts,1);assert.equal(report.held,1);
  const ready=await prepareInlineCandidate({...options,destination:path.join(f.root,'inline-candidate')});
  const staged=await openWriteDatabase(ready.candidate);
  try{
    assert.equal(inspectMutationReceipt(staged,'fixture',old[0].r).state,'retired_confirmed');
    assert.equal(inspectMutationReceipt(staged,'fixture',old[1].r).state,'confirmed');
    assert.equal(ready.live_changed,false);assert(!fs.existsSync(path.join(f.root,'receipt-archives')));
  }finally{staged.close();}
});
