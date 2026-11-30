export class PasswordChangeError extends Error {}

function sessionRequired() {
  return Object.assign(new PasswordChangeError('관리자 계정에 다시 로그인해 주세요.'), { code:'42501' });
}

export async function changeAdminPassword(auth,{ current, password, confirmation }) {
  if (!current || !password || password !== confirmation) {
    throw new PasswordChangeError('현재 비밀번호를 입력하고 새 비밀번호를 두 번 동일하게 입력해 주세요.');
  }
  if (current === password) throw new PasswordChangeError('현재 비밀번호와 다른 새 비밀번호를 입력해 주세요.');

  const account = await auth.getUser();
  if (account.error) {
    if ([401,403].includes(account.error.status) || account.error.name === 'AuthSessionMissingError') throw sessionRequired();
    throw new PasswordChangeError('관리자 세션을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  const user = account.data?.user;
  if (!user?.id || !user.email || user.is_anonymous) throw sessionRequired();

  const verified = await auth.signInWithPassword({ email:user.email, password:current });
  if (verified.error) {
    if (verified.error.code === 'invalid_credentials') throw new PasswordChangeError('현재 비밀번호가 올바르지 않습니다.');
    throw new PasswordChangeError('현재 비밀번호를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (!verified.data?.session || verified.data.user?.id !== user.id) throw sessionRequired();

  const { error } = await auth.updateUser({ password, current_password:current });
  if (error) {
    if (error.code === 'weak_password') throw new PasswordChangeError('새 비밀번호가 비밀번호 정책을 충족하지 않습니다.');
    if (error.code === 'same_password') throw new PasswordChangeError('다른 새 비밀번호를 입력해 주세요.');
    if (error.code === 'invalid_credentials') throw new PasswordChangeError('현재 비밀번호가 올바르지 않습니다.');
    throw new PasswordChangeError('비밀번호 변경 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }

  // Global sign-out revokes refresh tokens for this UID, including the session just used to verify the password.
  try {
    return { revoked: !(await auth.signOut({ scope:'global' })).error };
  } catch {
    return { revoked:false };
  }
}
