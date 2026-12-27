// A small rule-based stand-in for the app's journal extraction, so this page can work on
// whatever a visitor types without sending it anywhere. The real app asks Claude instead.

export type Table = "Habits" | "Log entries" | "Medication logs" | "Expenses";

export interface Found {
  start: number;
  end: number;
  table: Table;
  // What gets saved, e.g. "5,670 steps".
  record: string;
  // Set when the number was calculated rather than read, e.g. "4 km becomes 5,670".
  sum?: string;
}

// Same sum as the app (backend/src/common/journal.ts), with its default height of 170 cm.
export const stepsFromKm = (km: number, heightCm = 170) => Math.round((km * 1000) / ((heightCm * 0.415) / 100));

const WORD_NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const QTY = "(\\d[\\d,]*(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten)";
const TIME = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?";
// Where a loose phrase such as a meal or a purchase stops.
const STOP = "(?=\\s*(?:[,.;!?\\n]|$|\\s(?:and|then|but|before|after|while|on the way|at|with my|for (?:\\d|a|an|breakfast|lunch|dinner))\\b))";

const num = (s: string) => WORD_NUMBERS[s.toLowerCase()] ?? Number(s.replace(/,/g, ""));
const show = (n: number) => n.toLocaleString("en-IN");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function clock(h: string, m: string | undefined, half: string | undefined, evening: boolean): string | null {
  let hour = Number(h);
  const min = Number(m ?? 0);
  if (hour > 23 || min > 59) return null;
  const mark = half?.toLowerCase();
  if (mark && (hour < 1 || hour > 12)) return null;
  if (mark === "pm" && hour < 12) hour += 12;
  else if (mark === "am" && hour === 12) hour = 0;
  // "In bed at 11" means 23:00 when no am/pm is given.
  else if (!mark && evening && hour >= 8 && hour < 12) hour += 12;
  return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

const CATEGORIES: [string, RegExp][] = [
  ["groceries", /grocer|vegetable|veg\b|milk|fruit|supermarket|bread|eggs|rice/],
  ["food", /lunch|dinner|breakfast|coffee|tea\b|snack|restaurant|takeaway|pizza|cake|food/],
  ["transport", /cab|taxi|uber|ola\b|auto\b|bus|train|metro|petrol|fuel|parking|flight/],
  ["bills", /bill|electric|internet|phone|recharge|water bill/],
  ["health", /medicine|pharmacy|doctor|dentist|gym/],
  ["entertainment", /film|movie|cinema|concert|game|book/],
  ["shopping", /shoe|shirt|dress|clothes|gift|jacket|bag\b/],
  ["rent", /\brent\b/],
];
const categoryFor = (what: string) => CATEGORIES.find(([, re]) => re.test(what.toLowerCase()))?.[0] ?? "other";

interface Rule {
  re: RegExp;
  read: (m: RegExpExecArray) => Omit<Found, "start" | "end"> | null;
}

// Earlier rules win when two match the same words.
const RULES: Rule[] = [
  {
    re: new RegExp(`\\b(?:woke(?: up)?|got up|up|awake)\\s+at\\s+${TIME}\\b`, "gi"),
    read: (m) => {
      const t = clock(m[1], m[2], m[3], false);
      return t ? { table: "Log entries", record: `Woke at ${t}` } : null;
    },
  },
  {
    re: new RegExp(`\\b(?:went to (?:bed|sleep)|in bed|asleep|slept|bed)\\s+at\\s+${TIME}\\b`, "gi"),
    read: (m) => {
      const t = clock(m[1], m[2], m[3], true);
      return t ? { table: "Log entries", record: `In bed at ${t}` } : null;
    },
  },
  {
    re: /\b(?:(?:walked|did|took|got|hit)\s+)?(\d[\d,]*)\s*steps\b/gi,
    read: (m) => (num(m[1]) > 0 ? { table: "Habits", record: `${show(num(m[1]))} steps` } : null),
  },
  {
    re: new RegExp(`\\b(?:walked|ran|jogged|hiked|walk of|run of)\\s+(?:about\\s+|around\\s+)?${QTY}\\s*(km|kms|k|kilomet(?:er|re)s?|miles?|mi)\\b`, "gi"),
    read: (m) => {
      const miles = m[2].toLowerCase().startsWith("mi");
      const km = num(m[1]) * (miles ? 1.609 : 1);
      if (!(km > 0) || km > 200) return null;
      const steps = show(stepsFromKm(km));
      return { table: "Habits", record: `${steps} steps`, sum: `${m[1]} ${miles ? "miles" : "km"} becomes ${steps}` };
    },
  },
  {
    re: new RegExp(`\\b(?:(?:drank|had)\\s+)?${QTY}\\s*(glass(?:es)?|bottles?|lit(?:er|re)s?|l|ml)\\s+of\\s+water\\b`, "gi"),
    read: (m) => {
      const unit = m[2].toLowerCase();
      const each = unit.startsWith("glass") ? 250 : unit.startsWith("bottle") ? 500 : unit === "ml" ? 1 : 1000;
      const ml = Math.round(num(m[1]) * each);
      if (!(ml > 0) || ml > 20000) return null;
      return { table: "Habits", record: `${show(ml)} ml of water` };
    },
  },
  {
    re: /\b(\d{1,3})\s*(?:min|mins|minutes?)\s+(?:of\s+)?(yoga|exercise|gym|workout|stretching|swimming|cycling|running|pilates|weights)\b/gi,
    read: (m) => (num(m[1]) > 0 ? { table: "Habits", record: `${num(m[1])} minutes of exercise` } : null),
  },
  {
    re: /\b(?:did |some )?(yoga|gym|workout|stretching|swam|cycled|pilates|exercised)\s+for\s+(\d{1,3})\s*(?:min|mins|minutes?)\b/gi,
    read: (m) => (num(m[2]) > 0 ? { table: "Habits", record: `${num(m[2])} minutes of exercise` } : null),
  },
  {
    re: new RegExp(`\\b(?:spent|paid)\\s+(?:about\\s+|around\\s+)?(?:₹|rs\\.?|inr|\\$|£|€)?\\s*(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(?:rupees|rs))?(?:\\s+(?:on|for)\\s+(?:the\\s+|some\\s+|a\\s+)?([a-z][a-z '-]{1,40}?(?:\\s+and\\s+(?!then\\b)[a-z]+(?=\\s*(?:[,.;!?\\n]|$|\\son the way|\\sthen)))?)${STOP})?`, "gi"),
    read: (m) => {
      const amount = num(m[1]);
      if (!(amount > 0)) return null;
      return { table: "Expenses", record: `₹${show(amount)}, ${m[2] ? categoryFor(m[2]) : "other"}` };
    },
  },
  {
    re: /\btook\s+(?:my\s+|the\s+)?(vitamin\s+[a-z]\d{0,2}|iron|magnesium|calcium|zinc|omega 3|medicine|medication|meds|tablets?|pills?|antibiotics?|paracetamol|ibuprofen)\b/gi,
    read: (m) => ({ table: "Medication logs", record: `${capital(m[1].toLowerCase().replace(/^(vitamin) ([a-z])/, (_, v, l) => `${v} ${l.toUpperCase()}`))} taken` }),
  },
  {
    re: /\b(?:called|rang|phoned|spoke to|spoke with|call with)\s+(?:my\s+)?([a-z][a-z'-]+)(?:\s+for\s+(?:about\s+)?(\d{1,3}|an?|half an)\s*(min|mins|minutes?|hours?))?/gi,
    read: (m) => {
      if (/^(it|in|off|out|the|a|an|for|back|him|her|them)$/i.test(m[1])) return null;
      const n = m[2] ? (/half/i.test(m[2]) ? 0.5 : num(m[2])) : 0;
      const mins = Math.round(m[3]?.startsWith("h") ? n * 60 : n);
      return { table: "Log entries", record: `Call with ${capital(m[1])}${mins ? `, ${mins} minutes` : ""}` };
    },
  },
  {
    re: /\bweigh(?:ed|t)?\s+(?:is\s+|was\s+|in at\s+)?(\d{2,3}(?:\.\d+)?)\s*(?:kg|kilos?)\b/gi,
    read: (m) => ({ table: "Log entries", record: `Weight ${m[1]} kg` }),
  },
  {
    re: /\b(?:had|ate|eaten|made)\s+(?:some\s+|a\s+|an\s+)?([a-z][a-z ,'-]{1,50}?)\s+for\s+(breakfast|lunch|dinner)\b/gi,
    read: (m) => ({ table: "Log entries", record: `${capital(m[2].toLowerCase())}: ${m[1].trim()}` }),
  },
  {
    re: new RegExp(`\\b([a-z]+(?:\\s+(?:and|with)\\s+[a-z]+)?)\\s+for\\s+(breakfast|lunch|dinner)\\b`, "gi"),
    read: (m) => (/^(was|is|out|time|home|in|late|early|ready|up|met|went|made|had)$/i.test(m[1]) ? null : { table: "Log entries", record: `${capital(m[2].toLowerCase())}: ${m[1].toLowerCase()}` }),
  },
  {
    re: new RegExp(`\\b(?:ate|had)\\s+(?:some\\s+|a\\s+|an\\s+)?((?:[a-z]+\\s+){0,2}?(?:eggs?|toast|poha|oats|porridge|cereal|dal|rice|roti|curry|soup|salad|sandwich|pasta|pizza|dosa|idli|paneer|chicken|fish|fruit|banana|apple|noodles|khichdi|biryani|paratha)(?:\\s+(?:and|with)\\s+[a-z]+)?)\\b`, "gi"),
    read: (m) => ({ table: "Log entries", record: `Food: ${m[1].toLowerCase()}` }),
  },
  {
    re: /\b(eggs? and toast|toast and eggs?)\b/gi,
    read: (m) => ({ table: "Log entries", record: `Food: ${m[1].toLowerCase()}` }),
  },
];

// "Didn't walk", "skipped", "forgot to": the words just before a match say it never happened.
const NEGATED = /\b(?:not|never|no|skipped|forgot(?: to)?|without|didn['’]?t|haven['’]?t|hadn['’]?t|almost|nearly|should have|could have|wanted to)\s+(?:\w+\s+)?$/i;

export function readEntry(text: string): Found[] {
  const found: Found[] = [];
  for (const { re, read } of RULES) {
    for (const m of text.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].trimEnd().length;
      if (found.some((f) => start < f.end && f.start < end)) continue;
      const clause = text.slice(0, start).split(/[.,;!?\n]/).pop() ?? "";
      if (NEGATED.test(clause)) continue;
      const result = read(m as RegExpExecArray);
      if (result) found.push({ start, end, ...result });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

export const TABLE_ORDER: Table[] = ["Habits", "Log entries", "Medication logs", "Expenses"];

export function byTable(found: Found[]): { table: Table; records: string[] }[] {
  return TABLE_ORDER.map((table) => ({ table, records: found.filter((f) => f.table === table).map((f) => f.record) })).filter((t) => t.records.length > 0);
}
