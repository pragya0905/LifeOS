import { CognitoJwtVerifier } from "aws-jwt-verify";

// Only needed by chatAssistant, which runs behind a Lambda Function URL (required for
// response streaming) rather than API Gateway — Function URLs don't support Cognito JWT
// authorizers, so this is the one place in the app that verifies a token by hand instead of
// trusting API Gateway's own verification. Accepts the same two client IDs the shared
// HttpApi CognitoAuthorizer's `audience` list already accepts (see template.yaml).
let cachedVerifier: ReturnType<typeof CognitoJwtVerifier.create> | undefined;
let cachedAlexaVerifier: ReturnType<typeof CognitoJwtVerifier.create> | undefined;

function getVerifier() {
  if (!cachedVerifier) {
    cachedVerifier = CognitoJwtVerifier.create({
      userPoolId: process.env.USER_POOL_ID as string,
      tokenUse: "id",
      clientId: [process.env.WEB_CLIENT_ID as string, process.env.ALEXA_CLIENT_ID as string],
    });
  }
  return cachedVerifier;
}

// The Alexa skill forwards the account-linking ACCESS token, not an ID token, so it needs its own
// verifier limited to the Alexa client.
function getAlexaVerifier() {
  if (!cachedAlexaVerifier) {
    cachedAlexaVerifier = CognitoJwtVerifier.create({
      userPoolId: process.env.USER_POOL_ID as string,
      tokenUse: "access",
      clientId: process.env.ALEXA_CLIENT_ID as string,
    });
  }
  return cachedAlexaVerifier;
}

function bearerToken(authHeader: string | undefined): string {
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice("Bearer ".length) : authHeader;
  if (!token) throw new Error("Missing bearer token");
  return token;
}

export async function verifyIdToken(authHeader: string | undefined): Promise<string> {
  const payload = await getVerifier().verify(bearerToken(authHeader));
  return payload.sub;
}

// Web clients send ID tokens; the Alexa skill sends access tokens. Both resolve to the same
// Cognito `sub`, so the owner check downstream is unchanged.
export async function verifyChatToken(authHeader: string | undefined): Promise<string> {
  const token = bearerToken(authHeader);
  try {
    return (await getVerifier().verify(token)).sub;
  } catch {
    return (await getAlexaVerifier().verify(token)).sub;
  }
}
