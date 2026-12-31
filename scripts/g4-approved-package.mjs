// G4 immutable staging. No Firebase access, credentials, or remote writes.
// Candidate mode emits digest evidence only. Locked mode exposes only web/ to Pages.
import {readFile,writeFile,mkdtemp,rm,readdir,stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,join,relative,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const sha40=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const sha64=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const gen=x=>typeof x==='string'&&/^g4-[a-f0-9]{32}$/.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const reviewGeneration=sha=>'g4-'+hash('NO-DEPLOY-REVIEW:'+sha).slice(0,32);
const fail=msg=>{throw Error(msg);};
function checkTarget(sha,baseline,generation){
 if(!sha40(sha)||!sha40(baseline)||!gen(generation)||generation===reviewGeneration(sha))fail('exact source, baseline and distinct operating generation required');
}
export function requireLock({sha,generation,approvedSha,approvedGeneration,readyGeneration,runtimeDigest,publishDigest,confirmation}){
 if(confirmation!=='PUBLISH'||!sha40(sha)||sha!==approvedSha||!gen(generation)||generation===reviewGeneration(sha)||generation!==approvedGeneration||generation!==readyGeneration||!sha64(runtimeDigest)||!sha64(publishDigest))fail('release owner approval / ready generation lock');
}
export function enforceDigests(actual,expected){if(actual.runtimeDigest!==expected.runtimeDigest||actual.publishDigest!==expected.publishDigest)fail('approved digests differ');}
async function files(root,dir=root){
 const rows=[];for(const e of await readdir(dir,{withFileTypes:true})){
  const p=join(dir,e.name);
  if(e.isSymbolicLink()||e.name.startsWith('.'))fail('runtime path not public');
  if(e.isDirectory())rows.push(...await files(root,p));else if(e.isFile())rows.push({key:relative(root,p),p});else fail('runtime file type');
 }return rows;
}
async function stage({repo,sha,baseline,generation,out}){
 checkTarget(sha,baseline,generation);
 const git=(...a)=>execFileSync('git',['-C',repo,...a],{maxBuffer:64*1024*1024});
 if(git('rev-parse','HEAD').toString().trim()!==sha)fail('candidate HEAD mismatch');
 const covers=ref=>git('ls-tree','-r',ref,'--','lite/icons/covers').toString().trim().split('\n');
 const a=covers(baseline),b=covers(sha);
 if(a.length!==150||a.join('\n')!==b.join('\n')||a.some(x=>!/^100644 blob [a-f0-9]{40}\tlite\/icons\/covers\/\d{3}\.webp$/.test(x)))fail('approved photos differ');
 const publicConfig=git('show',sha+':lite/firebase-config.mjs');
 if(!publicConfig.equals(git('show',baseline+':lite/firebase-config.mjs')))fail('existing public Google/Kakao configuration differs');
 const match=/export default Object\.freeze\((\{[\s\S]*\})\);\s*$/.exec(publicConfig.toString());
 if(!match)fail('approved public config shape');
 const {kakaoJavascriptKey,...firebase}=JSON.parse(match[1]);
 if(firebase.projectId!=='tripoh-4566b'||! /^[a-f0-9]{32}$/i.test(kakaoJavascriptKey))fail('existing map/project config required');
 const pin={origin:'https://ai-tripoh.github.io',scope:'/lite/',databaseId:'(default)',generation,firebase};
 const photoManifest=JSON.parse(git('show',sha+':lite/tests/fixtures/g4-photo-sha256.json'));
 const tmp=await mkdtemp(join(tmpdir(),'tripoh-g4-package-'));
 try{
  const src=join(tmp,'source'),tar=join(tmp,'source.tar');
  execFileSync('mkdir',['-p',src]);await writeFile(tar,git('archive','--format=tar',sha,'lite'));execFileSync('tar',['-xf',tar,'-C',src]);
  const mod=await import(pathToFileURL(join(src,'lite/tools/g4-pages-preflight.mjs')));
  const result=await mod.stagePagesPreflight({repoDir:repo,approvedSha:sha,pin,photoManifest,outDir:out});
  const web=join(out,'web'),archive=join(tmp,'artifact.tar');
  execFileSync('tar',['-C',web,'--exclude=./.nojekyll','-cf',archive,'.']);
  const verifier=join(dirname(fileURLToPath(import.meta.url)),'verify-pages-artifact.py');
  const check=execFileSync('python3',[verifier,'--root',web,'--archive',archive],{encoding:'utf8'});
  const publishDigest=/Publish digest v1: ([a-f0-9]{64})/.exec(check)?.[1];
  if(!publishDigest||publishDigest!==result.publishDigest||result.photos!==150||result.files!==285||!result.stagedOnly)fail('candidate archive differs');
  const rows=(await files(join(web,'lite'))).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
  const h=createHash('sha256');for(const row of rows)h.update(createHash('sha256').update(await readFile(row.p)).digest());
  return {sourceSha:sha,photoBaseline:baseline,generation,photos:150,publicFiles:result.files,runtimeDigest:h.digest('hex'),publishDigest,noDeploy:true};
 }finally{await rm(tmp,{recursive:true,force:true});}
}
// Test the same exact gate used by release workflow; candidate values are NOT permissions.
function testLocks(result){
 const input={sha:result.sourceSha,generation:result.generation,approvedSha:result.sourceSha,approvedGeneration:result.generation,readyGeneration:result.generation,runtimeDigest:result.runtimeDigest,publishDigest:result.publishDigest,confirmation:'PUBLISH'};
 requireLock(input);enforceDigests(result,input);
 for(const [k,v] of [['approvedSha','0'.repeat(40)],['approvedGeneration','g4-'+'0'.repeat(32)],['readyGeneration',''],['confirmation','REVIEW'],['runtimeDigest','bad'],['publishDigest','bad']])assert.throws(()=>requireLock({...input,[k]:v}),k);
 assert.throws(()=>enforceDigests(result,{...input,runtimeDigest:'0'.repeat(64)}));
 assert.throws(()=>enforceDigests(result,{...input,publishDigest:'0'.repeat(64)}));
 assert.throws(()=>checkTarget(result.sourceSha,result.photoBaseline,reviewGeneration(result.sourceSha)));
 return 10; // one accepted lock plus nine rejection cases
}
const [mode,repoArg,sha,baseline,generation,dest]=process.argv.slice(2);
if(!['candidate','locked'].includes(mode)||!repoArg||!dest)fail('usage: candidate|locked repo sha baseline generation destination');
const repo=resolve(repoArg),destPath=resolve(dest);checkTarget(sha,baseline,generation);
if(await stat(destPath).then(()=>true,()=>false))fail('new output path required');
if(mode==='candidate'){
 const tmp=await mkdtemp(join(tmpdir(),'tripoh-g4-review-'));
 try{
  const result=await stage({repo,sha,baseline,generation,out:join(tmp,'stage')});
  const data={...result,evidenceOnly:true,activationNotVerified:true,releaseLockTests:testLocks(result)};
  await writeFile(destPath,JSON.stringify(data,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(data));
 }finally{await rm(tmp,{recursive:true,force:true});}
}else{
 const lock={sha,generation,approvedSha:process.env.APPROVED_SHA,approvedGeneration:process.env.APPROVED_GENERATION,readyGeneration:process.env.READY_GENERATION,runtimeDigest:process.env.APPROVED_RUNTIME_DIGEST,publishDigest:process.env.APPROVED_PUBLISH_DIGEST,confirmation:process.env.CONFIRMATION};
 requireLock(lock);
 let ok=false;
 try{
  const result=await stage({repo,sha,baseline,generation,out:destPath});
  enforceDigests(result,lock);ok=true;console.log(JSON.stringify({...result,lockVerified:true}));
 }finally{if(!ok)await rm(destPath,{recursive:true,force:true});}
}
