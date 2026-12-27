import { useMemo, useRef, useState, type FormEvent } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { byTable, readEntry } from "./parser";
import { SAMPLES } from "./samples";
import { REDUCED, useMedia } from "./useMedia";

interface Row {
  name: string;
  x: number;
  l: number;
  label: string;
  ai?: boolean;
  child?: boolean;
  // Label sits before the bar, for the last step.
  before?: boolean;
}

const LIMIT = 600;
// Seconds of animation for one percent of the panel's width.
const PACE = 0.034;
// Where Claude's reading ends, and how long the phrases then take to reach their tables.
const READ_END = 43;
const FLIGHT = 0.8;

export default function Entry() {
  const reduced = useMedia(REDUCED);
  const [text, setText] = useState(SAMPLES[0]);
  const [draft, setDraft] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const writeButton = useRef<HTMLButtonElement>(null);
  const played = useRef(false);

  const found = useMemo(() => readEntry(text), [text]);
  const tables = useMemo(() => byTable(found), [found]);

  const rows = useMemo(() => {
    const sums = found.flatMap((f) => (f.sum ? [f.sum] : []));
    const list: Row[] = [
      { name: "API Gateway", x: 0, l: 4, label: "Checks the sign-in token" },
      { name: "Save the text", x: 4, l: 5, label: "Safe even if every AI step fails" },
      { name: "Claude reads it", x: 9, l: READ_END - 9, label: "Reply must match a schema", ai: true },
      { name: "Bedrock embeds it", x: 9, l: 16, label: "Makes it searchable by meaning" },
    ];
    if (sums.length) list.push({ name: "Code works out steps", x: READ_END, l: 2, label: sums.join(", ") });
    const x = READ_END + (sums.length ? 2 : 0);
    if (tables.length) tables.forEach((t, i) => list.push({ name: t.table, x, l: 6 + (i % 3), label: t.records.join("; "), child: true }));
    else list.push({ name: "Tables", x, l: 2, label: "Nothing to write", child: true });
    list.push({ name: "Claude reviews the day", x: x + 9, l: 28, label: "Uses the records just written", ai: true, before: true });
    return list;
  }, [found, tables]);

  useGSAP(
    () => {
      if (draft !== null || reduced) return;
      const first = !played.current;
      const t = gsap.timeline(first ? { scrollTrigger: { trigger: root.current, start: "top 65%", once: true, onEnter: () => (played.current = true) } } : {});
      // Phrases leave one after another, but a long entry should not take any longer overall.
      const gap = Math.min(0.14, 0.9 / Math.max(found.length, 1));
      gsap.utils.toArray<HTMLElement>(".r", root.current).forEach((el, i) => {
        const at = rows[i].x * PACE + (rows[i].x >= READ_END && found.length ? FLIGHT + gap * (found.length - 1) : 0);
        const length = Math.max(rows[i].l * PACE, 0.12);
        t.from(el.querySelector(".b"), { scaleX: 0, duration: length, ease: "none" }, at).from(el.querySelector(".l"), { autoAlpha: 0, duration: 0.25 }, at + length * 0.6);
      });
      const marks = gsap.utils.toArray<HTMLElement>("mark", root.current);
      if (marks.length) t.from(marks, { backgroundSize: "0% 100%", duration: 0.3, stagger: 1 / marks.length, ease: "power1.inOut" }, 0.4);

      // Each phrase leaves the sentence and lands on the row for its table.
      const flying: HTMLElement[] = [];
      let flight: gsap.core.Timeline | undefined;
      t.call(
        () => {
          const panel = root.current!;
          const home = panel.getBoundingClientRect();
          flight = gsap.timeline();
          marks.forEach((mark, i) => {
            const target = panel.querySelector(`[data-table="${found[i].table}"] .l`);
            if (!target) return;
            const a = mark.getClientRects()[0];
            const b = target.getBoundingClientRect();
            const chip = document.createElement("span");
            chip.className = "chip";
            chip.setAttribute("aria-hidden", "true");
            chip.textContent = mark.textContent;
            panel.append(chip);
            flying.push(chip);
            const right = home.width - chip.offsetWidth - 8;
            const at = i * gap;
            gsap.set(chip, { x: Math.min(a.left - home.left - 10, right), y: a.top - home.top, autoAlpha: 0 });
            flight!
              .to(chip, { autoAlpha: 1, duration: 0.12 }, at)
              .to(chip, { x: Math.min(b.left - home.left, right), duration: FLIGHT - 0.1, ease: "power2.inOut" }, at)
              .to(chip, { y: b.top - home.top - 6, duration: FLIGHT - 0.1, ease: "power2.in" }, at)
              .to(chip, { scale: 0.7, autoAlpha: 0, duration: 0.22, onComplete: () => chip.remove() }, at + FLIGHT - 0.1);
          });
        },
        [],
        READ_END * PACE,
      );
      return () => {
        flight?.kill();
        flying.forEach((chip) => chip.remove());
      };
    },
    { dependencies: [run, draft === null, reduced], revertOnUpdate: true, scope: root },
  );

  const show = (next: string) => {
    setText(next);
    setDraft(null);
    played.current = true;
    setRun((r) => r + 1);
  };
  const closeEditor = () => requestAnimationFrame(() => writeButton.current?.focus());
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!draft?.trim()) return;
    show(draft.trim());
    closeEditor();
  };

  const count = found.length;
  const parts = [];
  let cursor = 0;
  for (const f of found) {
    parts.push(text.slice(cursor, f.start), <mark key={f.start}>{text.slice(f.start, f.end)}</mark>);
    cursor = f.end;
  }
  parts.push(text.slice(cursor));

  return (
    <section className="w entry" id="journal">
      <div className="intro">
        <h2>Follow one journal entry into the database</h2>
        <p>Most of the records in LifeOS are never typed into a form. This is what happens between pressing save and seeing them. Write your own entry to try it.</p>
      </div>
      <div className="panel" ref={root}>
        {draft === null ? (
          <div className="src">
            <p className="said">{parts}</p>
            <p className="sum" role="status">
              {count === 0 ? "Saved, but these rules found no details. Try a distance, a meal, a bedtime or an amount you spent." : `${count} ${count === 1 ? "detail" : "details"} found and saved to ${tables.length} ${tables.length === 1 ? "table" : "tables"}.`}
            </p>
            <div className="btns">
              <button ref={writeButton} className="main" onClick={() => setDraft(text)}>
                Write your own
              </button>
              <button onClick={() => show(SAMPLES[(SAMPLES.indexOf(text) + 1) % SAMPLES.length])}>Try another</button>
              {!reduced && <button onClick={() => show(text)}>Replay</button>}
            </div>
          </div>
        ) : (
          <form className="src" onSubmit={save}>
            <label htmlFor="entry">Your entry</label>
            <textarea
              id="entry"
              autoFocus
              maxLength={LIMIT}
              rows={6}
              value={draft}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save(e);
              }}
            />
            <p className="sum">Up to {LIMIT} characters. It stays in this browser tab.</p>
            <div className="btns">
              <button className="main" disabled={!draft.trim()}>
                Save entry
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  closeEditor();
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        <div className={draft === null ? "tr" : "tr off"} aria-hidden={draft !== null}>
          {rows.map((r) => (
            <div key={r.name} data-table={r.child ? r.name : undefined} className={`r${r.ai ? " ai" : ""}${r.child ? " in" : ""}`}>
              <b>{r.name}</b>
              <div className={r.before ? "t before" : "t"} style={{ "--x": `${r.x}%`, "--l": `${r.l}%` } as React.CSSProperties}>
                <i className="b" />
                <span className="l">{r.label}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="note">The order and overlap follow the real code; bar lengths are only illustrative. On this page a few simple rules stand in for Claude, so nothing you type is sent anywhere.</p>
    </section>
  );
}
