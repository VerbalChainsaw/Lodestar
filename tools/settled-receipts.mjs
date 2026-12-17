import path from 'node:path';
import {prepareCandidate,prepareInlineCandidate} from '../src/settled-retention.mjs';

const switches=new Set(['--source','--config','--batch','--proof','--sha256','--candidate']);
async function main(){
  const args=process.argv.slice(2),o={};const inline=args[0]==='inline';if(inline)args.shift();
  for(let i=0;i<args.length;i+=2){
    if(!switches.has(args[i])||!args[i+1]||args[i+1].startsWith('--')||Object.hasOwn(o,args[i]))throw Error('Unknown, missing or duplicate option: '+args[i]);o[args[i]]=args[i+1];
  }
  if(inline){
    if(!o['--source']||!o['--config']||o['--batch']||o['--proof']||o['--sha256'])throw Error('inline requires --source and --config; only --candidate is optional.');
    console.log(JSON.stringify(await prepareInlineCandidate({source:path.resolve(o['--source']),config:path.resolve(o['--config']),destination:o['--candidate']?path.resolve(o['--candidate']):null}),null,2));return;
  }
  if(!['--source','--config','--batch','--proof','--sha256'].every(k=>o[k]))throw Error('Usage: node tools/settled-receipts.mjs --source db --config interfaces.json --batch receipt-archives/batch --proof verified.json --sha256 verifiedFileDigest [--candidate NEW_DIRECTORY]');
  const report=await prepareCandidate({source:path.resolve(o['--source']),config:path.resolve(o['--config']),batch:path.resolve(o['--batch']),
    proofFile:path.resolve(o['--proof']),proofSha256:o['--sha256'].toLowerCase(),destination:o['--candidate']?path.resolve(o['--candidate']):null});
  console.log(JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
