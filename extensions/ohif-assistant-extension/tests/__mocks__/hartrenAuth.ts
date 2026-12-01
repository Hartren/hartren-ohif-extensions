/**
 * Stand-in for @hartren/auth, @hartren/auth/ohif and @hartren/auth/popup in unit tests. The popup
 * sign-in tests inject their own fakes; these only keep imports working.
 */
export function createHartrenAuth(): never {
  throw new Error('@hartren/auth is not available in unit tests');
}

export function installOhifAccessToken(auth: { getAccessToken(): Promise<string | null> }, config: any): () => void {
  config.accessToken = () => auth.getAccessToken();
  return () => {
    delete config.accessToken;
  };
}

export function signInWithPopup(): Promise<never> {
  return Promise.reject(Object.assign(new Error('popup_blocked'), { code: 'popup_blocked' }));
}
