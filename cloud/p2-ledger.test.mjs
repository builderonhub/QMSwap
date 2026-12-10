import test from 'node:test';import assert from 'node:assert/strict';import {createLedger} from './p2-ledger.mjs';
function fixture(){let data={scope:'s',cap:'100',used:'0',pending:null,halted:false},tmp,fail=false;const git=(cmd,...args)=>{switch(cmd){case'fetch':return '';case'rev-parse':return 'head';case'show':return JSON.stringify(data);case'hash-object':tmp=JSON.parse(args.at(-1).input);return 'blob';case'mktree':return 'tree';case'commit-tree':return 'commit';case'push':if(fail)throw Error('push failed');data=tmp;return '';}};return {git,get:()=>data,fail:()=>fail=true};}
test('durable reserve, receipt and cap across invocations',()=>{const f=fixture();let b=createLedger({git:f.git,scope:'s',cap:100n});b.reserve(5n,10n);assert.equal(f.get().pending,'uncertain');b.submitted('0x'+'ab'.repeat(32));b=createLedger({git:f.git,scope:'s',cap:100n});b.confirmed({status:1});assert.equal(b.status().used,'50');assert.throws(()=>b.reserve(6n,10n),/exhausted/);});
test('push failure stops reservation',()=>{const f=fixture(),b=createLedger({git:f.git,scope:'s',cap:100n});f.fail();assert.throws(()=>b.reserve(1n,1n),/push failed/);assert.equal(f.get().used,'0');});
test('uncertain broadcast never retried',()=>{const f=fixture();let b=createLedger({git:f.git,scope:'s',cap:100n});b.reserve(1n,1n);b=createLedger({git:f.git,scope:'s',cap:100n});assert.throws(()=>b.reserve(1n,1n),/pending/);});
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('real Git state branch refuses concurrent stale push',()=>{
 const d=mkdtempSync(join(tmpdir(),'qms-ledger-')), bare=join(d,'remote.git'), work=join(d,'work');
 const run=(cwd,...args)=>{const opts=typeof args.at(-1)==='object'?args.pop():{};return execFileSync('git',args,{cwd,...opts,encoding:'utf8',stdio:['pipe','pipe','pipe']});};
 try{
  run(d,'init','--bare',bare);mkdirSync(work);run(work,'init');const git=(...a)=>run(work,...a);git('config','user.name','Test');git('config','user.email','test@example.invalid');git('remote','add','origin',bare);
  const blob=git('hash-object','-w','--stdin',{input:JSON.stringify({scope:'s',cap:'100',used:'0',pending:null,halted:false})}).trim();const cfg=git('hash-object','-w','--stdin',{input:'{"git":{"deploymentEnabled":false}}'}).trim();const tree=git('mktree',{input:`100644 blob ${blob}\tkeeper.json\n100644 blob ${cfg}\tvercel.json\n`}).trim();const c=git('commit-tree',tree,'-m','init').trim();git('push','origin',c+':refs/heads/qms-keeper-state');
  const a=createLedger({git,scope:'s',cap:100n}),b=createLedger({git,scope:'s',cap:100n});a.reserve(1n,2n);assert.throws(()=>b.reserve(1n,3n));a.submitted('0x'+'12'.repeat(32));a.confirmed({status:1});const next=createLedger({git,scope:'s',cap:100n});assert.equal(next.status().used,'2');assert.equal(next.status().pending,null);assert.equal(JSON.parse(git('show','FETCH_HEAD:vercel.json')).git.deploymentEnabled,false);
 }finally{rmSync(d,{recursive:true,force:true});}
});