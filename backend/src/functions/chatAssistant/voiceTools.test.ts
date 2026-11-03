import { describe, expect, it } from "vitest";
import { isVoiceAllowedTool } from "./voiceTools";

describe("isVoiceAllowedTool", () => {
  it("withholds deletes and edits to existing records", () => {
    expect(isVoiceAllowedTool("delete_task")).toBe(false);
    expect(isVoiceAllowedTool("update_medication")).toBe(false);
    expect(isVoiceAllowedTool("set_budget")).toBe(false);
  });
  it("keeps reads and simple logging", () => {
    expect(isVoiceAllowedTool("get_schedule")).toBe(true);
    expect(isVoiceAllowedTool("create_task")).toBe(true);
    expect(isVoiceAllowedTool("log_habit")).toBe(true);
    expect(isVoiceAllowedTool("log_medication")).toBe(true);
  });
});
