import assert from 'node:assert/strict';
import test from 'node:test';
import { changeAdminPassword } from '../admin/password.js';
import { clearAdminSession } from '../shared/supabase.js';

const values = { current:'fixture-current', password:'fixture-next', confirmation:'fixture-next' };
const user = { id:'admin-uid', email:'admin@example.test', is_anonymous:false };

function fixture({ account={ data:{user} }, verified={ data:{user,session:{}} }, update={}, signOut={} }={}) {
  const calls = [];
  const auth = {
    async getUser() { calls.push('account'); return account; },
    async signInWithPassword(credentials) {
      assert.deepEqual(credentials,{email:user.email,password:values.current});
      calls.push('verify');
      return verified;
    },
    async updateUser(attributes) {
      assert.deepEqual(attributes,{password:values.password,current_password:values.current});
      calls.push('update');
      return update;
    },
    async signOut(options) {
      assert.deepEqual(options,{scope:'global'});
      calls.push('revoke');
      return signOut;
    },
  };
  return {auth,calls};
}

test('password change verifies the current credential for the existing UID before updating and revoking',async()=>{
  const {auth,calls}=fixture();
  assert.deepEqual(await changeAdminPassword(auth,values),{revoked:true});
  assert.deepEqual(calls,['account','verify','update','revoke']);
});

test('mismatch and reused passwords never reach Auth',async()=>{
  const {auth,calls}=fixture();
  await assert.rejects(changeAdminPassword(auth,{...values,confirmation:'different'}),/동일하게/);
  await assert.rejects(changeAdminPassword(auth,{...values,password:values.current,confirmation:values.current}),/다른 새 비밀번호/);
  assert.deepEqual(calls,[]);
});

test('wrong password, wrong UID and anonymous session cannot reach updateUser',async()=>{
  const invalid=fixture({verified:{error:{code:'invalid_credentials'}}});
  await assert.rejects(changeAdminPassword(invalid.auth,values),/올바르지 않습니다/);
  assert.deepEqual(invalid.calls,['account','verify']);

  const switched=fixture({verified:{data:{user:{...user,id:'other-uid'},session:{}}}});
  await assert.rejects(changeAdminPassword(switched.auth,values),{code:'42501'});
  assert.deepEqual(switched.calls,['account','verify']);

  const anonymous=fixture({account:{data:{user:{...user,is_anonymous:true}}}});
  await assert.rejects(changeAdminPassword(anonymous.auth,values),{code:'42501'});
  assert.deepEqual(anonymous.calls,['account']);
});

test('rejected password leaves the session active and a failed revocation is distinguishable',async()=>{
  const rejected=fixture({update:{error:{code:'weak_password'}}});
  await assert.rejects(changeAdminPassword(rejected.auth,values),/정책/);
  assert.deepEqual(rejected.calls,['account','verify','update']);

  const failed=fixture({signOut:{error:{status:503}}});
  assert.deepEqual(await changeAdminPassword(failed.auth,values),{revoked:false});
  assert.deepEqual(failed.calls,['account','verify','update','revoke']);
});

test('fallback clears only the administrator storage keys',()=>{
  const key='my-arcade-admin-auth-v1';
  const entries=new Map([[key,'token'],[key+'-user','user'],[key+'-code-verifier','code'],['my-arcade-auth-v1','guest']]);
  const old=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{ configurable:true,value:{removeItem:key=>entries.delete(key)} });
  try {
    clearAdminSession();
    assert.deepEqual([...entries],[['my-arcade-auth-v1','guest']]);
  } finally {
    if (old) Object.defineProperty(globalThis,'sessionStorage',old);
    else delete globalThis.sessionStorage;
  }
});
