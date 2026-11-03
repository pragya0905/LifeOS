import { describe, expect, it } from "vitest";
import { handler } from "./index";

function envelope(request: Record<string, unknown>) {
  return {
    version: "1.0",
    session: { new: true, sessionId: "amzn1.echo-api.session.test", application: { applicationId: "amzn1.ask.skill.test" }, user: { userId: "amzn1.ask.account.test" }, attributes: {} },
    context: {
      System: {
        application: { applicationId: "amzn1.ask.skill.test" },
        user: { userId: "amzn1.ask.account.test" },
        device: { deviceId: "amzn1.ask.device.test", supportedInterfaces: {} },
        apiEndpoint: "https://api.amazonalexa.com",
      },
    },
    request: { requestId: "amzn1.echo-api.request.test", timestamp: new Date().toISOString(), locale: "en-IN", ...request },
  };
}

describe("alexaSkillHandler", () => {
  it("answers a launch request with the welcome message", async () => {
    type Response = { response: { outputSpeech: { ssml: string } } };
    const response = await new Promise<Response>((resolve, reject) => {
      const callback = (err: unknown, res: Response) => (err ? reject(err) : resolve(res));
      (handler as (event: unknown, context: unknown, cb: typeof callback) => unknown)(
        envelope({ type: "LaunchRequest" }),
        {},
        callback,
      );
    });
    expect(response.response.outputSpeech.ssml).toContain("Welcome to LifeOs");
  });
});

describe("habitValue", () => {
  it("converts a spoken liter of water to milliliters", async () => {
    const { habitValue } = await import("./index");
    expect(habitValue("water", 1, "liter")).toBe(1000);
    expect(habitValue("water", 500, "milliliter")).toBe(500);
    expect(habitValue("steps", 2000, undefined)).toBe(2000);
  });
});
