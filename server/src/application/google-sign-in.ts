/** Google's sign-in, as the login flow needs it (多帳號 Task 2); infrastructure/google/google-sign-in.ts is Google's */
export interface GoogleSignIn {
  clientId: string;
  /** who may have issued its id_tokens */
  issuers: readonly string[];
  /** Google's page that asks the person to sign in, and sends them back to redirectUri with a code */
  authorizeUrl(p: { redirectUri: string; state: string; nonce: string; challenge: string }): string;
  /** the id_token's claims for the code, from Google's token endpoint (unchecked); throws when Google refuses */
  exchange(p: { code: string; verifier: string; redirectUri: string }): Promise<Record<string, unknown>>;
}
