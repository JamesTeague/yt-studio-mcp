export interface StoredTokens {
  access_token: string;
  refresh_token: string;
  expiry_date: number; // epoch ms
  scope: string;
  token_type: string;
}

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}
