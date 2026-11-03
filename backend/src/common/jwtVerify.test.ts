import { describe, expect, it, vi, beforeEach } from "vitest";

const verify = vi.fn();
const create = vi.fn(() => ({ verify }));
vi.mock("aws-jwt-verify", () => ({ CognitoJwtVerifier: { create } }));

describe("verifyChatToken", () => {
  beforeEach(() => {
    vi.resetModules();
    verify.mockReset();
    create.mockClear();
    process.env.USER_POOL_ID = "pool";
    process.env.WEB_CLIENT_ID = "web";
    process.env.ALEXA_CLIENT_ID = "alexa";
  });

  it("accepts a web ID token and returns its subject", async () => {
    verify.mockResolvedValueOnce({ sub: "user-1" });
    const { verifyChatToken } = await import("./jwtVerify");
    await expect(verifyChatToken("Bearer id-token")).resolves.toBe("user-1");
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ tokenUse: "id" }));
  });

  it("falls back to an Alexa access token limited to the Alexa client", async () => {
    verify.mockRejectedValueOnce(new Error("wrong token_use")).mockResolvedValueOnce({ sub: "user-2" });
    const { verifyChatToken } = await import("./jwtVerify");
    await expect(verifyChatToken("Bearer access-token")).resolves.toBe("user-2");
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ tokenUse: "access", clientId: "alexa" }));
  });

  it("rejects when neither verifier accepts the token", async () => {
    verify.mockRejectedValue(new Error("invalid"));
    const { verifyChatToken } = await import("./jwtVerify");
    await expect(verifyChatToken("Bearer bad")).rejects.toThrow("invalid");
  });
});
