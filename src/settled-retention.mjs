// The receipt catalog can be changed only on a freshly created candidate.
// Production promotion is deliberately separate: all selected readers must
// understand fences and existing backup headers must still resolve their ID.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {backup} from 'node:sqlite';
import {admittedTransaction, openReadDatabase, openWriteDatabase, readMetadata} from './database.mjs';
import {nativeDatabasePath} from './database-schema.mjs';
import {canonicalStringify} from './json.mjs';
import {normalizeMutationRequest} from './records.mjs';
import {settledReceiptFence,isRetiredReceipt,decodeReceiptStorage} from './receipt-storage.mjs';
import {validateStoredReceipt} from './stored-semantics.mjs';

const hash=x=>createHash('sha256').update(x).digest('hex');
const check=(c,m)=>{if(!c)throw Error(m);};
const idRE=/^mutation-receipt:[0-9a-f]{64}$/u,hex=/^[0-9a-f]{64}$/u;
const same=(a,b)=>path.resolve(a)===path.resolve(b);
const json=bytes=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
function direct(p,file=true) {
  p=path.resolve(p);for(let c=p;;c=path.dirname(c)){
    check(!fs.lstatSync(c).isSymbolicLink(),'Symlink/reparse path refused: '+c);
    if(c===path.dirname(c))break;
  }
  check(same(fs.realpathSync.native(p),p),'Path redirection refused: '+p);
  const s=fs.lstatSync(p);check(file?s.isFile():s.isDirectory(),'Unexpected path type: '+p);
  return p;
}
function read(p,max) {
  const s=fs.statSync(direct(p));check(s.size<=max,'Evidence exceeds allowed bytes');
  return fs.readFileSync(p);
}
const identity=r=>'mutation-receipt:'+hash(canonicalStringify([r.database_instance_id,r.database_epoch,r.request_id]));
function snapshotContent(db) {
  const h=createHash('sha256');let counts={};
  for (const [t,order,where] of [['metadata','key',''],['records','id',"WHERE type!='mutation-receipt'"],['aliases','alias,record_id',''],['links','from_id,relationship,to_id',''],['sources','record_id,origin','']]){
    counts[t]=0;h.update(t+'\n');
    for(const row of db.prepare('SELECT * FROM '+t+' '+where+' ORDER BY '+order).iterate()){
      h.update(canonicalStringify(row)+'\n');counts[t]++;
    }
  }
  return {sha256:h.digest('hex'),counts};
}
function memberMap(proof){
  check(proof.format==='lodestar-settled-proof-v1'&&Array.isArray(proof.segments)&&proof.segments.length>0&&proof.segments.length<=256,'Unrecognized evidence');
  const members=new Map(),names=new Set();
  for(const s of proof.segments){
    check(/^(segment|history)-[0-9]{4}$/.test(s.name)&&!names.has(s.name)&&s.file===(s.name.startsWith('segment-')?'snapshot.db.gz':'receipts.db.gz')&&hex.test(s.archive_sha256)&&hex.test(s.manifest_sha256)&&Number.isSafeInteger(s.archive_bytes)&&s.archive_bytes>0&&Array.isArray(s.members)&&s.members.length>0,'Bad segment');names.add(s.name);
    for(const m of s.members){
      check(idRE.test(m.id)&&!members.has(m.id)&&hex.test(m.raw_sha256)&&hex.test(m.payload_sha256)&&hex.test(m.header_sha256)&&Number.isSafeInteger(m.revision)&&m.revision>0,'Invalid duplicate/foreign evidence');
      members.set(m.id,{...m,segment:s});
    }
  }
  return members;
}
// A disk journal may name a current or old binding. Fail closed on an
// unidentifiable entry; a new unknown file must never silently relax a hold.
function dependencies(db,source,config,metadata,all){
  const holds=new Map(),h=createHash('sha256');let journalCount=0;
  const hold=(id,reason)=>{if(all.has(id)){const v=holds.get(id)??new Set();v.add(reason);holds.set(id,v);}};
  const explicit=(s,reason)=>{for(const m of s.matchAll(/mutation-receipt:[0-9a-f]{64}/gu))hold(m[0],reason);};
  if(config){const conf=json(read(config,2**20));const selected=conf.runtime?.database;
    check(typeof selected==='string'&&same(path.resolve(path.dirname(config),selected),source),'Config selects a different database');}
  const roots=new Set([path.join(path.dirname(source),'cli-pending'),path.join(path.dirname(source),'pending')]);
  if(config)roots.add(path.join(path.dirname(config),'pending'));
  if(process.platform==='win32'&&process.env.LOCALAPPDATA)roots.add(path.join(process.env.LOCALAPPDATA,'Lodestar Loader','pending'));
  for(const root of [...roots].sort()){
    h.update(root+'\n');
    if(!fs.existsSync(root)){h.update('absent\n');continue;}
    direct(root,false);
    for(const name of fs.readdirSync(root).sort()){
      const dir=direct(path.join(root,name),false), files=fs.readdirSync(dir).sort(),data={};
      check(files.includes('request.json'),'Unidentifiable journal: '+dir);
      h.update(dir+'\n');
      for(const f of files){const bytes=read(path.join(dir,f),64*1024**2);h.update(f+'\n'+hash(bytes)+'\n');
        if(['context.json','request.json','response.json'].includes(f))data[f]=json(bytes);}
      const r=normalizeMutationRequest(data['request.json']),ctx=data['context.json'];
      journalCount++;
      if(ctx && typeof ctx.database==='string' && !same(ctx.database,source))continue;
      if(r.database_instance_id!==metadata.database_instance_id||r.database_epoch!==metadata.database_epoch)continue;
      const id=identity(r);
      // Even an otherwise confirmed archival row remains ineligible while a
      // surviving journal needs its payload or its exact disposition is unknown.
      if(all.has(id))hold(id,'saved-request-journal');
      explicit(JSON.stringify(r.preconditions),'journal-precondition');
    }
  }
  // Inspect all nonreceipt records for explicit dependency IDs. A mention may
  // prove conservative; it can be resolved separately, never silently discarded.
  for(const row of db.prepare("SELECT id,content_json FROM records WHERE type!='mutation-receipt'").iterate())explicit(row.content_json,'record-reference');
  for(const [table,cols] of [['links','from_id,to_id'],['sources','record_id,metadata_json'],['aliases','record_id,alias']])
    for(const row of db.prepare('SELECT '+cols+' FROM '+table).iterate())for(const x of Object.values(row))explicit(String(x),'association');
  return {holds,journals_sha256:h.digest('hex'),journal_count:journalCount};
}
function observe(db,liveSource,config,batch,proof){
  check(same(proof.source,liveSource)&&same(proof.batch,batch)&&same(path.dirname(batch),path.join(path.dirname(liveSource),'receipt-archives')),'Wrong batch/source');
  direct(batch,false);
  const meta=readMetadata(db);check(meta.schema_version==='6'&&canonicalStringify(meta)===canonicalStringify(proof.metadata),'Store identity or revision changed; rerun verification');
  const all=memberMap(proof),byId=new Map(),allRows=new Map();
  for(const row of db.prepare("SELECT id,content_json FROM records WHERE type='mutation-receipt' ORDER BY id").iterate()){
    allRows.set(row.id,hash(row.content_json));
    const s=JSON.parse(row.content_json)?._lodestar_storage;
    if(!s?.manifest)continue;
    const abs=path.resolve(s.manifest),rel=path.relative(batch,abs);
    if(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))continue;
    const m=all.get(row.id);
    check(m&&s.id===row.id&&s.codec==='archive'&&s.format==='lodestar-receipt-storage-v1'&&same(s.manifest,path.join(batch,m.segment.name,'manifest.json'))&&
      s.archive_sha256===m.segment.archive_sha256&&s.raw_sha256===m.raw_sha256&&hash(row.content_json)===m.header_sha256,'Unverified live pointer or stale header');
    byId.set(row.id,row.content_json);
  }
  check(byId.size===all.size,'Evidence contains missing or unowned IDs');
  const index=fs.existsSync(path.join(batch,'index.json'))?'index.json':'ready.json';
  check(hash(read(path.join(batch,index),16*1024**2))===proof.index_sha256,'Batch index changed');
  for(const s of proof.segments){
    const folder=direct(path.join(batch,s.name),false), mf=read(path.join(folder,'manifest.json'),2**20);
    check(hash(mf)===s.manifest_sha256&&json(mf).archive_sha256===s.archive_sha256&&same(json(mf).archive,path.join(folder,s.file)),'Segment manifest changed');
    check(fs.statSync(direct(path.join(folder,s.file))).size===s.archive_bytes,'Archive size changed');
  }
  const dep=dependencies(db,liveSource,config,meta,all),held=[],eligible=[];
  for(const s of proof.segments){
    const reasons=new Set(s.members.flatMap(m=>[...(dep.holds.get(m.id)??[])]));
    if(reasons.size)held.push({name:s.name,receipts:s.members.length,bytes:s.archive_bytes,reasons:[...reasons].sort()});
    else eligible.push(s);
  }
  const protectedHash=createHash('sha256');const replace=new Set(eligible.flatMap(e=>e.members.map(m=>m.id)));
  for(const [id,digest] of allRows)if(!replace.has(id))protectedHash.update(id+':'+digest+'\n');
  const result={identity:meta,scope:batch,proof_sha256:hash(canonicalStringify(proof)),protected_receipts:allRows.size-replace.size,
    protected_receipts_sha256:protectedHash.digest('hex'),current:snapshotContent(db),
    journals_sha256:dep.journals_sha256,journal_count:dep.journal_count,held,eligible_segments:eligible.map(s=>s.name),
    eligible_receipts:replace.size,eligible_archive_bytes:eligible.reduce((a,s)=>a+s.archive_bytes,0)};
  return {eligible,plan:result,digest:hash(canonicalStringify(result))};
}
export async function prepareCandidate({source,config,batch,proofFile,proofSha256,destination}){
  source=direct(source);batch=direct(batch,false);if(config)config=direct(config);
  const bytes=read(proofFile,16*1024**2);check(hex.test(proofSha256)&&hash(bytes)===proofSha256,'Verifier output hash mismatch');
  const proof=json(bytes);const input=await openReadDatabase(source);let candidate;
  try{
    const old=observe(input,source,config,batch,proof);
    if(!destination)return {...old.plan,plan_sha256:old.digest};
    // Never replace existing files, write to live, or promote an unverified DB.
    const parent=direct(path.dirname(destination),false),dir=path.join(parent,path.basename(destination));
    check(!same(dir,path.dirname(source))&&!same(dir,batch),'Not an isolated candidate');
    fs.mkdirSync(dir,{recursive:false,mode:0o700});
    const target=path.join(dir,'candidate.db');
    await backup(input,nativeDatabasePath(target));
    candidate=await openWriteDatabase(target);
    const again=observe(candidate,source,config,batch,proof);check(old.digest===again.digest,'Candidate no longer matches plan');
    let fenceBytes=0;const changed=new Set();
    admittedTransaction(candidate,()=>{
      const put=candidate.prepare("UPDATE records SET content_json=? WHERE id=? AND type='mutation-receipt' AND content_json=?");
      const get=candidate.prepare("SELECT content_json FROM records WHERE id=? AND type='mutation-receipt'");
      for(const s of again.eligible)for(const m of s.members){
        const oldText=get.get(m.id)?.content_json;check(oldText&&hash(oldText)===m.header_sha256,'Stale receipt');
        const fence=settledReceiptFence(m.id,m.revision,m.payload_sha256);
        check(put.run(fence,m.id,oldText).changes===1,'Compare-and-swap failed');fenceBytes+=Buffer.byteLength(fence);changed.add(m.id);
      }
    });
    const cur=snapshotContent(candidate);check(canonicalStringify(cur)===canonicalStringify(old.plan.current),'Project data or associations changed');
    const protectedHash=createHash('sha256');let unchanged=0,count=0;
    for(const r of candidate.prepare("SELECT id,content_json FROM records WHERE type='mutation-receipt' ORDER BY id").iterate()){
      if(changed.has(r.id)){check(isRetiredReceipt(r.content_json,{id:r.id}),'Invalid staged fence');count++;}
      else {protectedHash.update(r.id+':'+hash(r.content_json)+'\n');unchanged++;}
    }
    check(count===changed.size&&unchanged===old.plan.protected_receipts&&protectedHash.digest('hex')===old.plan.protected_receipts_sha256,'Unrelated receipts changed');
    check(candidate.prepare('PRAGMA integrity_check').all().every(x=>x.integrity_check==='ok'),'Candidate integrity failed');
    check(observe(input,source,config,batch,proof).digest===old.digest,'Live references or pending evidence changed during staging');
    // An old SQLite checkpoint still selects the original absolute manifest
    // paths. Stage small, exact-membership replacement manifests and prove
    // that the real old headers resolve even with no gzip in the staging tree.
    const markerRoot=path.join(dir,'retired-manifests');fs.mkdirSync(markerRoot,{mode:0o700});
    const preparedMarkers=[];let oldHeaderChecks=0;
    for(const s of again.eligible){
      const memberTable=Object.fromEntries(s.members.map(m=>[m.id,{raw_sha256:m.raw_sha256,payload_sha256:m.payload_sha256,revision:m.revision}]));
      const marker={format:'lodestar-settled-segment-v1',archive_sha256:s.archive_sha256,members:memberTable};
      const markerDir=path.join(markerRoot,s.name);fs.mkdirSync(markerDir,{mode:0o700});
      const markerPath=path.join(markerDir,'manifest.json'),bytes=Buffer.from(canonicalStringify(marker)+'\n','utf8');
      fs.writeFileSync(markerPath,bytes,{flag:'wx',flush:true});
      for(const m of s.members){
        const original=JSON.parse(input.prepare("SELECT content_json FROM records WHERE id=? AND type='mutation-receipt'").get(m.id).content_json);
        original._lodestar_storage.manifest=markerPath;let retired=false;
        try{decodeReceiptStorage(canonicalStringify(original),{id:m.id});}
        catch(e){retired=e.code==='receipt_retired'&&e.identifiers?.payload_sha256===m.payload_sha256;}
        check(retired,'Old backup header did not resolve the staged marker');oldHeaderChecks++;
      }
      preparedMarkers.push({name:s.name,gzip:s.file,archive_bytes:s.archive_bytes,archive_sha256:s.archive_sha256,original_manifest_sha256:s.manifest_sha256,retired_manifest_sha256:hash(bytes)});
    }
    const report={...old.plan,plan_sha256:old.digest,proof_file_sha256:proofSha256,candidate:target,fence_bytes:fenceBytes,backup_headers_checked:oldHeaderChecks,prepared_markers:preparedMarkers,integrity:'ok',live_changed:false,bytes_reclaimed:0};
    fs.writeFileSync(path.join(dir,'candidate-report.json'),JSON.stringify(report,null,2)+'\n',{encoding:'utf8',flag:'wx',flush:true});
    return report;
  }finally{candidate?.close();input.close();}
}

// Future routine: plan or distill settled inline receipts directly on a fresh
// candidate. Unlike lossless repack this does not manufacture another archive.
// Retain newest 256, at least 30 days, and anything a journal/current row cites.
export async function prepareInlineCandidate({source,config,destination}){
  source=direct(source);config=direct(config);const original=await openReadDatabase(source);
  let work;const cutoff=new Date(Date.now()-30*86400000).toISOString();
  function selection(db){
    const meta=readMetadata(db);check(meta.schema_version==='6','Current schema required');
    const eligible=new Map();let bytes=0;
    const q=db.prepare("WITH hot AS (SELECT id FROM records WHERE type='mutation-receipt' AND coalesce(json_extract(content_json,'$._lodestar_storage.codec'),'plain') IN ('plain','gzip') ORDER BY cast(json_extract(content_json,'$._lodestar.revision') as integer) DESC,id LIMIT 256) SELECT id,content_json,updated_at FROM records WHERE type='mutation-receipt' AND coalesce(json_extract(content_json,'$._lodestar_storage.codec'),'plain') IN ('plain','gzip') AND id NOT IN (SELECT id FROM hot) AND updated_at < ? AND octet_length(content_json) BETWEEN 4096 AND 67108864 AND coalesce(json_extract(content_json,'$._lodestar_storage.raw_bytes'),octet_length(content_json))<=67108864 ORDER BY updated_at,id LIMIT 1024");
    for(const row of q.iterate(cutoff)){
      if(bytes+Buffer.byteLength(row.content_json)>64*1024**2)break;
      const text=decodeReceiptStorage(row.content_json,{id:row.id}),v=validateStoredReceipt(JSON.parse(text),{id:row.id,databaseInstanceId:meta.database_instance_id});
      check(v.database_epoch===meta.database_epoch,'Receipt from other epoch; no retirement');
      const fence=settledReceiptFence(row.id,v.committed_revision,v.payload_sha256);
      bytes+=Buffer.byteLength(row.content_json);eligible.set(row.id,{id:row.id,header_sha256:hash(row.content_json),fence});
    }
    const dep=dependencies(db,source,config,meta,eligible);
    for(const id of dep.holds.keys())eligible.delete(id);
    let originalBytes=0;const protectedHash=createHash('sha256');let other=0;
    for(const row of db.prepare("SELECT id,content_json FROM records WHERE type='mutation-receipt' ORDER BY id").iterate()){
      if(eligible.has(row.id))originalBytes+=Buffer.byteLength(row.content_json);
      else {protectedHash.update(row.id+':'+hash(row.content_json)+'\n');other++;}
    }
    const current=snapshotContent(db),summary={schema:'lodestar-inline-retention-v1',metadata:meta,current,held:dep.holds.size,eligible_receipts:eligible.size,eligible_payload_bytes:originalBytes,
      fence_bytes:[...eligible.values()].reduce((a,v)=>a+Buffer.byteLength(v.fence),0),unaffected_receipts:other,unaffected_receipts_sha256:protectedHash.digest('hex'),journals_sha256:dep.journals_sha256,minimum_age_days:30,keep_latest:256};
    return {eligible,summary,digest:hash(canonicalStringify([summary,[...eligible.values()]]))};
  }
  try{
    const initial=selection(original);if(!destination||!initial.eligible.size)return {...initial.summary,bytes_reclaimed:0,live_changed:false};
    const dir=path.join(direct(path.dirname(destination),false),path.basename(destination));fs.mkdirSync(dir,{mode:0o700});
    const target=path.join(dir,'candidate.db');await backup(original,nativeDatabasePath(target));work=await openWriteDatabase(target);
    const again=selection(work);check(initial.digest===again.digest,'Stale inline retention plan');
    admittedTransaction(work,()=>{
      const get=work.prepare("SELECT content_json FROM records WHERE type='mutation-receipt' AND id=?");
      const put=work.prepare("UPDATE records SET content_json=? WHERE type='mutation-receipt' AND id=? AND content_json=?");
      for(const m of again.eligible.values()){const row=get.get(m.id);check(row&&hash(row.content_json)===m.header_sha256&&put.run(m.fence,m.id,row.content_json).changes===1,'Changed inline receipt');}
    });
    // Reclaim pages only in the separate candidate. The original remains untouched.
    work.exec('VACUUM');
    const proof=createHash('sha256');
    for(const row of work.prepare("SELECT id,content_json FROM records WHERE type='mutation-receipt' ORDER BY id").iterate()){
      const m=again.eligible.get(row.id);if(m)check(row.content_json===m.fence&&isRetiredReceipt(row.content_json,{id:row.id}),'Missing inline fence');
      else proof.update(row.id+':'+hash(row.content_json)+'\n');
    }
    check(proof.digest('hex')===initial.summary.unaffected_receipts_sha256&&canonicalStringify(snapshotContent(work))===canonicalStringify(initial.summary.current),'Unrelated inline state changed');
    check(work.prepare('PRAGMA integrity_check').all().every(x=>x.integrity_check==='ok')&&selection(original).digest===initial.digest,'Failed integrity or stale original');
    const report={...initial.summary,candidate:target,candidate_bytes:fs.statSync(target).size,plan_sha256:initial.digest,integrity:'ok',bytes_reclaimed:0,live_changed:false};
    fs.writeFileSync(path.join(dir,'candidate-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',flush:true});return report;
  }finally{work?.close();original.close();}
}
