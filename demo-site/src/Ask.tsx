import { useEffect, useState } from "react";
import gsap from "gsap";
import { REDUCED, useMedia } from "./useMedia";

interface Script {
  ask: string;
  tool: string;
  returned: string;
  reply: string;
  card?: { title: string; when: string };
}

const SCRIPTS: Script[] = [
  {
    ask: "When did I last see Riya?",
    tool: "search_journal",
    returned: "Closest entry by meaning: Monday 14 December",
    reply: "Yesterday. You wrote that you had lunch with Riya, that it cost ₹380, and that the design review had moved to Wednesday.",
  },
  {
    ask: "Am I on track with groceries this month?",
    tool: "get_progress_summary",
    returned: "₹3,730 of ₹7,000 spent by day 15, heading for ₹7,709",
    reply: "Not quite. You have spent ₹3,730 of your ₹7,000 grocery budget and there are 16 days left. At this pace you would finish near ₹7,709, about ₹709 over.",
  },
  {
    ask: "Add “call the bank” for tomorrow at 11",
    tool: "create_task",
    returned: "Task saved",
    reply: "Done. It is on your list for tomorrow at 11:00.",
    card: { title: "Call the bank", when: "Wed 16 Dec, 11:00" },
  },
];

export default function Ask() {
  const reduced = useMedia(REDUCED);
  const [pick, setPick] = useState({ index: 0, run: 0 });
  // 0 asked, 1 tool called, 2 tool returned, 3 and up: that many words of the reply, plus 2.
  const [step, setStep] = useState(Infinity);
  const [undone, setUndone] = useState(false);
  const script = SCRIPTS[pick.index];
  const words = script.reply.split(" ");
  const done = step >= words.length + 2;

  useEffect(() => {
    if (pick.run === 0 || reduced) {
      setStep(Infinity);
      return;
    }
    const total = SCRIPTS[pick.index].reply.split(" ").length;
    const t = gsap.timeline();
    const typed = { n: 2 };
    setStep(0);
    t.call(() => setStep(1), [], 0.45)
      .call(() => setStep(2), [], 1.35)
      .to(typed, { n: total + 2, duration: total * 0.055, ease: "none", onUpdate: () => setStep(Math.floor(typed.n)) }, 1.7);
    return () => void t.kill();
  }, [pick, reduced]);

  return (
    <section className="w ask" id="assistant">
      <div>
        <h2>Ask it about your own records</h2>
        <p className="body">The assistant looks things up before it answers, through the same API the app uses. Pick a question to see which tool it reaches for.</p>
        <div className="qs">
          {SCRIPTS.map((s, i) => (
            <button
              key={s.ask}
              aria-pressed={i === pick.index}
              onClick={() => {
                setUndone(false);
                setPick((p) => ({ index: i, run: p.run + 1 }));
              }}
            >
              {s.ask}
            </button>
          ))}
        </div>
        <p className="note">A scripted replay with sample data, not a live model.</p>
      </div>
      <div className="chat" role="log" aria-busy={!done}>
        <p className="me">{script.ask}</p>
        {step >= 1 && (
          <p className="tool">
            <b>{script.tool}</b>
            <span>{step >= 2 ? script.returned : "Looking it up"}</span>
          </p>
        )}
        {step >= 3 && <p className="reply">{done ? script.reply : words.slice(0, step - 2).join(" ")}</p>}
        {done && script.card && (
          <div className="card">
            <div>
              <b className={undone ? "gone" : undefined}>{script.card.title}</b>
              <span>{undone ? "Removed from your list" : script.card.when}</span>
            </div>
            <button onClick={() => setUndone((u) => !u)}>{undone ? "Add it back" : "Undo"}</button>
          </div>
        )}
      </div>
    </section>
  );
}
