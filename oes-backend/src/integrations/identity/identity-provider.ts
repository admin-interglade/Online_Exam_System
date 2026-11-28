/**
 * External identity provider (OIDC/SAML SSO for organizations or schools). Interface only:
 * no login flow exists in the foundation. The identity module must use authorization code
 * flow with PKCE, validate `state` and `nonce`, and verify ID-token signature, issuer,
 * audience and expiry before trusting any claim.
 */
export interface AuthorizationRequest {
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
}

export interface ExternalIdentity {
  readonly provider: string;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
}

export interface IdentityProvider {
  buildAuthorizationUrl(request: AuthorizationRequest): string;
  exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    nonce: string;
  }): Promise<ExternalIdentity>;
}

export class MockIdentityProvider implements IdentityProvider {
  buildAuthorizationUrl(request: AuthorizationRequest): string {
    const url = new URL('https://idp.mock.invalid/authorize');
    url.searchParams.set('redirect_uri', request.redirectUri);
    url.searchParams.set('state', request.state);
    url.searchParams.set('nonce', request.nonce);
    url.searchParams.set('code_challenge', request.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.href;
  }

  exchangeCode(input: { code: string }): Promise<ExternalIdentity> {
    return Promise.resolve({
      provider: 'mock',
      subject: `mock-${input.code}`,
      email: null,
      emailVerified: false,
    });
  }
}
