import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function fixture(){
 const storage=new Map([['maxiems-platform-token','old'],['maxicom-app-session','user']]),requests=[];
 class Socket{static CONNECTING=0;static OPEN=1;readyState=1;constructor(){queueMicrotask(()=>this.onopen())}send(value){requests.push({socket:this,...JSON.parse(value)})}}
 const compile=(path,exports,require)=>runInNewContext(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require,WebSocket:Socket,sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},setTimeout,clearTimeout,TextEncoder,crypto:globalThis.crypto});
 const api={};compile('../src/lib/services/bms-api.ts',api,name=>name==='$app/environment'?{browser:true}:name.endsWith('/app-auth')?{signOutApp:()=>storage.delete('maxicom-app-session')}:name.endsWith('/backend-settings')?{bmsWebSocketUrl:()=> 'ws://test/'}:{});
 return{api,storage,requests,compile,respond:(request,response)=>request.socket.onmessage({data:JSON.stringify({id:request.id,...response})})};
}
const ready=()=>new Promise(resolve=>setImmediate(resolve));
test('invalid/revoked token clears identities and notifies once, retains RPC detail',async()=>{
 const f=fixture();let notices=0;f.api.onBmsSessionExpired(()=>notices++);
 const result=Promise.allSettled([f.api.listBmsStrings(),f.api.listBmsStrings()]);await ready();
 for(const request of f.requests)f.respond(request,{error:{message:'Session is invalid or expired',code:-32000,data:{kind:'security'}}});
 const values=await result;assert.equal(values[0].reason.code,-32000);assert.equal(values[0].reason.data.kind,'security');assert.equal(f.storage.size,0);assert.equal(notices,1);
});
test('missing token at startup clears persisted app user',()=>{const f=fixture();f.storage.delete('maxiems-platform-token');let notices=0;f.api.onBmsSessionExpired(()=>notices++);f.api.expireBmsSession(null);assert.equal(f.storage.size,0);assert.equal(notices,1)});
test('permissions, validation and transport errors preserve session',async()=>{
 for(const message of ['Administrator permission is required','Invalid string ID']){const f=fixture(),result=assert.rejects(f.api.listBmsStrings());await ready();f.respond(f.requests[0],{error:{message}});await result;assert.equal(f.api.bmsSessionToken(),'old');assert.ok(f.storage.has('maxicom-app-session'))}
 const f=fixture();await assert.rejects(f.api.openemsRpc('read',{token:'old'},5),/did not respond/);assert.equal(f.api.bmsSessionToken(),'old');
});
test('late rejection cannot invalidate new login, subsequent calls use new token',async()=>{
 const f=fixture(),old=assert.rejects(f.api.listBmsStrings());await ready();const login=f.api.authenticateBms('admin','secret');await ready();f.respond(f.requests[1],{result:{token:'new',username:'admin',roles:['PLATFORM_ADMIN']}});await login;f.respond(f.requests[0],{error:{message:'BMS session is invalid or expired'}});await old;assert.equal(f.api.bmsSessionToken(),'new');assert.ok(f.storage.has('maxicom-app-session'));
 const next=f.api.listBmsStrings();await ready();assert.equal(f.requests[2].params.token,'new');f.respond(f.requests[2],{result:{strings:[]}});await next;
});
test('login awaits backend, propagates error and keeps RTS local auth',async()=>{
 const f=fixture(),login={};let resolveAuth,rejectAuth,calls=0,signedOut=0;
 f.compile('../src/lib/services/application-login.ts',login,name=>name.endsWith('/app-auth')?{saveBmsAppUser:user=>user,signInApp:async()=>({username:'admin'}),signOutApp:()=>signedOut++}:{clearBmsSession(){},authenticateBms(){calls++;return new Promise((resolve,reject)=>{resolveAuth=resolve;rejectAuth=reject})}});
 let completed=false;const pending=login.signInApplication('admin','secret',{device:{product:'bms'}}).then(()=>completed=true);await ready();assert.equal(completed,false);resolveAuth({username:'operator',roles:['BMS_OPERATOR']});await pending;assert.equal(completed,true);
 const failed=assert.rejects(login.signInApplication('admin','bad',{device:{product:'bms'}}),/Invalid username/);await ready();rejectAuth(new Error('Invalid username or password'));await failed;assert.equal(signedOut,1);
 await login.signInApplication('admin','secret',{device:{product:'rts'}});assert.equal(calls,2);
});

test('recovery login preserves the rotation requirement across session readback', async () => {
 const f = fixture();
 const result = { token: 'recovery-token', username: 'admin', roles: [], passwordChangeRequired: true };
 const login = f.api.authenticateBms('admin', 'temporary-password');
 await ready();
 f.respond(f.requests[0], { result });
 assert.equal((await login).passwordChangeRequired, true);
 const profile = f.api.getBmsPrincipal();
 await ready();
 assert.equal(f.requests[1].params.token, result.token);
 f.respond(f.requests[1], { result });
 assert.equal((await profile).passwordChangeRequired, true);

 const keyboard = f.api.notifyBmsKeyboard('normal');
 await ready();
 assert.deepEqual(f.requests[2].params, { action: 'normal' });
 f.respond(f.requests[2], { result: {} });
 await keyboard;
 await f.api.notifyBmsKeyboard('dialer');
 assert.equal(f.requests.length, 3);
 assert.equal(f.api.bmsSessionToken(), result.token);
});
