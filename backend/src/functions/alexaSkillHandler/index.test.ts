import { describe, expect, it, vi } from "vitest";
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

describe("askAssistant", () => {
  const enc = new TextEncoder();
  const streamOf = (chunks: string[]) =>
    new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(enc.encode(c));
        controller.close();
      },
    });

  it("joins text deltas from the NDJSON stream, across chunk boundaries", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        streamOf([
          '{"type":"text","delta":"You have "}\n{"type":"text","de',
          'lta":"2 tasks."}\n{"type":"done","conversationId":"c"}\n',
        ]),
      )) as typeof fetch;
    try {
      const { askAssistant } = await import("./index");
      let sent = "";
      globalThis.fetch = (async (_url: string, init: RequestInit) => {
        sent = String(init.body);
        return new Response(
          streamOf([
            '{"type":"text","delta":"You have "}\n{"type":"text","de',
            'lta":"2 tasks."}\n{"type":"done","conversationId":"c"}\n',
          ]),
        );
      }) as typeof fetch;
      const result = await askAssistant("tok", "what are my tasks", -330);
      expect(JSON.parse(sent).message).toBe("what are my tasks");
      expect(result).toEqual({ reply: "You have 2 tasks.", timedOut: false });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("returns the partial reply and flags a timeout when the stream stalls", async () => {
    vi.useFakeTimers();
    const original = globalThis.fetch;
    globalThis.fetch = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as typeof fetch;
    try {
      const { askAssistant, ASSISTANT_DEADLINE_MS } = await import("./index");
      const pending = askAssistant("tok", "anything", undefined);
      await vi.advanceTimersByTimeAsync(ASSISTANT_DEADLINE_MS + 10);
      await expect(pending).resolves.toEqual({ reply: "", timedOut: true });
    } finally {
      globalThis.fetch = original;
      vi.useRealTimers();
    }
  });
});
