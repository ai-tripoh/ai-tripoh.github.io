// Offline after an exact public Git checkout. No Firebase connection or deploy.
// Only digest evidence is exported by CI, NOT the generated web/private host.
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
const [repoArg,sha,baseSha,evidenceArg]=process.argv.slice(2);
if(!repoArg||!evidenceArg||!/^[0-9a-f]{40}$/.test(sha??'')||!/^[0-9a-f]{40}$/.test(baseSha??''))throw Error('exact candidate and photo baseline required');
const repo=resolve(repoArg),evidence=resolve(evidenceArg);
const git=(...args)=>execFileSync('git',['-C',repo,...args],{maxBuffer:32*1024*1024});
if(git('rev-parse','HEAD').toString().trim()!==sha)throw Error('candidate HEAD mismatch');
const covers=ref=>git('ls-tree','-r',ref,'--','lite/icons/covers').toString().trim().split('\n');
const a=covers(baseSha),b=covers(sha);
if(a.length!==150||a.join('\n')!==b.join('\n')||a.some(x=>!/^100644 blob [a-f0-9]{40}\tlite\/icons\/covers\/\d{3}\.webp$/.test(x)))throw Error('baseline photos differ');
const config=git('show',sha+':lite/firebase-config.mjs').toString();
const match=/export default Object\.freeze\((\{[\s\S]*\})\);\s*$/.exec(config);
if(!match)throw Error('approved public config shape');
const {kakaoJavascriptKey,...firebase}=JSON.parse(match[1]);
if(firebase.projectId!=='tripoh-4566b'||! /^[a-f0-9]{32}$/i.test(kakaoJavascriptKey))throw Error('existing map/project config required');
// Review generation is not an approved operating generation. Never upload
// the staged web, production rules, or private host to an artifact.
const pin={origin:'https://ai-tripoh.github.io',scope:'/lite/',databaseId:'(default)',generation:'g4-'+createHash('sha256').update('NO-DEPLOY-REVIEW:'+sha).digest('hex').slice(0,32),firebase};
const photoManifest=JSON.parse(git('show',sha+':lite/tests/fixtures/g4-photo-sha256.json'));
const tmp=await mkdtemp(join(tmpdir(),'tripoh-candidate-review-'));
try{
 const src=join(tmp,'immutable-source');execFileSync('mkdir',['-p',src]);
 const tar=join(tmp,'source.tar');await writeFile(tar,git('archive','--format=tar',sha,'lite'));execFileSync('tar',['-xf',tar,'-C',src]);
 const stage=await import(pathToFileURL(join(src,'lite/tools/g4-pages-preflight.mjs')));
 const out=join(tmp,'stage');
 const result=await stage.stagePagesPreflight({repoDir:repo,approvedSha:sha,pin,photoManifest,outDir:out});
 const archive=join(tmp,'artifact.tar');execFileSync('tar',['-C',join(out,'web'),'--exclude=./.nojekyll','-cf',archive,'.']);
 const verifier=join(dirname(fileURLToPath(import.meta.url)),'verify-pages-artifact.py');
 const checked=execFileSync('python3',[verifier,'--root',join(out,'web'),'--archive',archive],{encoding:'utf8'});
 const digest=/Publish digest v1: ([a-f0-9]{64})/.exec(checked)?.[1];
 if(!digest||digest!==result.publishDigest||result.photos!==150||result.files!==285||!result.stagedOnly)throw Error('candidate archive differs');
 const data={sourceSha:sha,photoBaseline:baseSha,photos:150,publicFiles:result.files,publishDigest:digest,noDeploy:true,evidenceOnly:true,reviewGenerationNotApproved:true};
 await writeFile(evidence,JSON.stringify(data,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(data));
}finally{await rm(tmp,{recursive:true,force:true});}
