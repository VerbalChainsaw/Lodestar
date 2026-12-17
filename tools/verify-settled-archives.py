"""Offline verifier: only reads confirmed receipt-segment archives, one scratch
SQLite image at a time. Output contains replay hashes and row evidence, never
request bodies or past project contents. Does not edit the source or archives.
"""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import tempfile

HASH = re.compile(r"[0-9a-f]{64}\Z")
RECEIPT = re.compile(r"mutation-receipt:[0-9a-f]{64}\Z")
SEG = re.compile(r"(?:segment|history)-[0-9]{4}\Z")
MAX_SEG = 512 * 1024 ** 2
MAX_SEGMENTS = 256
CHUNK = 1024 ** 2

def require(ok, why):
    if not ok:
        raise ValueError(why)

def rawhash(data):
    return hashlib.sha256(data).hexdigest()

def direct(p, directory=False):
    p = Path(os.path.abspath(p))
    for a in (p,*p.parents):
        s = a.lstat()
        require(not a.is_symlink() and not (getattr(s,'st_file_attributes',0) & 1024), 'linked evidence path: '+str(a))
    require((p.is_dir() if directory else p.is_file()), 'not direct evidence: '+str(p))
    return p

def bounded(p, maximum):
    require(direct(p).stat().st_size <= maximum, 'oversize evidence file')
    return p.read_bytes()

def stream_digest(fileobj, limit, dest=None):
    h=hashlib.sha256();b=0
    while True:
        c=fileobj.read(CHUNK)
        if not c: break
        b+=len(c)
        require(b<=limit,'archive exceeds its byte budget')
        h.update(c)
        if dest:dest.write(c)
    return h.hexdigest(),b

def read_db(p):
    c=sqlite3.connect(p.as_uri()+'?mode=ro',uri=True,timeout=0)
    c.execute('pragma query_only=on')
    return c

def run(source,batch,scratch,max_compressed,max_decoded):
    source=direct(source);batch=direct(batch,True);scratch=direct(scratch,True)
    require(batch.parent == direct(source.parent/'receipt-archives',True), 'batch not in selected store receipt-archives')
    segments=sorted(p for p in batch.iterdir() if SEG.fullmatch(p.name))
    require(0<len(segments)<=MAX_SEGMENTS,'unexpected segment count')
    with read_db(source) as c:
        meta=dict(c.execute('select key,value from metadata'))
        rows={};codec_unknown=False
        for i,raw in c.execute("select id,content_json from records where type='mutation-receipt' and json_extract(content_json,'$._lodestar_storage.codec') in ('archive','archive-pointer')"):
            obj=json.loads(raw);s=obj['_lodestar_storage'];m=Path(s['manifest'])
            if batch not in m.parents: continue
            require(m.is_absolute() and m.parent.parent==batch and SEG.fullmatch(m.parent.name) and m.name=='manifest.json','unexpected manifest under batch')
            require(s['codec']=='archive' and s['format']=='lodestar-receipt-storage-v1' and s['id']==i and RECEIPT.fullmatch(i) and obj['state']=='known','noncommitted or unsupported selected receipt')
            rows[i]=(raw,s,obj['_lodestar']['revision'])
    index_file=batch/'index.json'
    if index_file.exists():
        index_bytes=bounded(index_file,16*1024**2);index=json.loads(index_bytes)
        require(isinstance(index['entries'],list) and len(index['entries'])==len(rows),'index membership differs from live')
        seen=set()
        for e in index['entries']:
            i=e['id']
            require(i not in seen and i in rows and e['header']==rows[i][0],'index entry/header mismatch')
            seen.add(i)
        require(all(index['metadata'][k]==meta[k] for k in ('schema_version','database_epoch','database_instance_id','created_at')),'index store mismatch')
        index_hash=rawhash(index_bytes)
    else:
        # Batch from native repack may use ready.json rather than index.json.
        ready=bounded(batch/'ready.json',16*1024**2);index=json.loads(ready)
        require(index.get('archived_receipts')==len(rows) and len(index.get('archives',[]))==len(segments),'ready report mismatch')
        require(all(index['source_identity'][k]==meta[k] for k in ('schema_version','database_epoch','database_instance_id','created_at')),'ready identity mismatch')
        index_hash=rawhash(ready)
    budget=[0,0]; output=[];found=set()
    for directory in segments:
        direct(directory,True)
        mf=direct(directory/'manifest.json');mfbytes=bounded(mf,1024**2);m=json.loads(mfbytes)
        archive=direct(directory/('snapshot.db.gz' if directory.name.startswith('segment-') else 'receipts.db.gz'))
        require(Path(m['archive'])==archive and m['format']=='isolated-lean-candidate-v1','unexpected manifest location/format')
        require(set(p.name for p in directory.iterdir())=={'manifest.json',archive.name},'additional segment files/active restored cache; do not remove')
        require(all(HASH.fullmatch(m[k]) for k in ['archive_sha256','snapshot_sha256']) and all(m['snapshot_metadata'][k]==meta[k] for k in ('schema_version','database_epoch','database_instance_id','created_at')),'manifest identity mismatch')
        for n,key in enumerate(['archive_bytes','snapshot_bytes']):
            size=m[key];require(type(size) is int and 0<size<=MAX_SEG,'per-segment size exceeded')
            budget[n]+=size
            require(budget[n]<=(max_compressed,max_decoded)[n],'batch exceeds explicit byte budgets')
        with archive.open('rb') as f:
            require(stream_digest(f,m['archive_bytes'])==(m['archive_sha256'],m['archive_bytes']),'compressed hash mismatch')
        with tempfile.TemporaryDirectory(prefix='lodestar-receipt-read-',dir=scratch) as td:
            p=Path(td)/'readonly.db'
            with gzip.open(archive,'rb') as f, p.open('xb') as out:
                require(stream_digest(f,m['snapshot_bytes'],out)==(m['snapshot_sha256'],m['snapshot_bytes']),'decoded hash mismatch')
            db=read_db(p)
            members=[]
            try:
                require(db.execute('pragma quick_check').fetchall()==[('ok',)],'bad archive database')
                require(set(q[0] for q in db.execute("select name from sqlite_schema where type='table'"))=={'records','metadata'},'segment has additional tables')
                require(dict(db.execute('select key,value from metadata'))==m['snapshot_metadata'],'snapshot metadata mismatch')
                for id,kind,raw in db.execute('select id,type,cast(content_json as blob) from records order by id'):
                    require(kind=='mutation-receipt' and id in rows and id not in found,'unowned segment row')
                    text,ref,rev=rows[id]
                    require(Path(ref['manifest'])==mf and ref['archive_sha256']==m['archive_sha256'] and ref['raw_bytes']==len(raw) and rawhash(raw)==ref['raw_sha256'],'row bytes differ from live source')
                    # Extract only the small fields needed for anti-replay.
                    data=json.loads(raw)
                    v=data['value']; rid=v['request_id']; op=v['operation']
                    require(isinstance(rid,str) and rid and isinstance(op,str) and op and type(rev) is int and rev>0 and v['database_epoch']==meta['database_epoch'] and v['committed_revision']==rev==data['_lodestar']['revision'] and v['database_revision_before']+1==rev and data['state']=='known' and isinstance(v['result'],dict) and 'data' in v['result'] and isinstance(v['before_images'],list) and isinstance(v['changed_ids'],list),'not a committed receipt')
                    identity=json.dumps([meta['database_instance_id'],v['database_epoch'],rid],ensure_ascii=False,separators=(',',':')).encode()
                    require(id=='mutation-receipt:'+rawhash(identity) and HASH.fullmatch(v['payload_sha256']),'receipt identity/digest mismatch')
                    members.append(dict(id=id,revision=rev,raw_sha256=ref['raw_sha256'],payload_sha256=v['payload_sha256'],header_sha256=rawhash(text.encode())))
                    found.add(id)
                    del data,v,raw
            finally:db.close()
        require(members,'empty segment is not a retirement candidate')
        output.append(dict(name=directory.name,file=archive.name,archive_bytes=m['archive_bytes'],archive_sha256=m['archive_sha256'],manifest_sha256=rawhash(mfbytes),members=members))
        print(f'Verified {directory.name}, {len(members)} receipts',file=__import__('sys').stderr,flush=True)
    require(found==set(rows),'unaccounted live pointers')
    return dict(format='lodestar-settled-proof-v1',source=str(source),batch=str(batch),metadata=meta,index_sha256=index_hash,segments=output,compressed_bytes=budget[0],decoded_bytes=budget[1])

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for k in ['source','batch','scratch','output']: p.add_argument('--'+k,required=True,type=Path)
    for k in ['max-compressed','max-decoded']:p.add_argument('--'+k,required=True,type=int)
    a=p.parse_args()
    result=run(a.source,a.batch,a.scratch,a.max_compressed,a.max_decoded)
    with a.output.open('x',encoding='utf-8',newline='\n') as f:json.dump(result,f,separators=(',',':'));f.write('\n')
