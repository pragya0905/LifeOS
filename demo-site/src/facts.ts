// Counted from the code. The hero line and the architecture table both read from here.
export const FACTS = {
  lambdas: ["Lambda functions", "78"],
  routes: ["API routes", "70"],
  screens: ["Screens and pages", "21"],
  tables: ["DynamoDB tables", "19"],
  jobs: ["Scheduled jobs", "6"],
  tools: ["Tools the assistant can call", "40"],
  tests: ["Automated tests", "450"],
} as const;

export const PROOF: [string, string][] = [
  [FACTS.lambdas[1], "Lambda functions"],
  [FACTS.tables[1], "DynamoDB tables"],
  [FACTS.tools[1], "assistant tools"],
  [FACTS.tests[1], "automated tests"],
];
