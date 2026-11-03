// Tools withheld from voice turns: deletes, edits to existing records, and settings changes.
// A spoken request can be misheard, and these cannot be confirmed by reading a screen.
const VOICE_WITHHELD_TOOLS = new Set([
  "delete_task",
  "delete_routine_template",
  "delete_medication",
  "delete_expense",
  "forget_fact",
  "update_medication",
  "update_routine_template",
  "update_expense",
  "update_log_entry",
  "update_memory",
  "set_budget",
  "set_goal",
  "update_profile",
  "set_meal_plan_batch",
  "set_meal_plan_template_batch",
]);

export function isVoiceAllowedTool(name: string): boolean {
  return !VOICE_WITHHELD_TOOLS.has(name);
}
