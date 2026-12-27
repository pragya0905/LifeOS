import { useEffect, useRef, useState, type ReactNode } from "react";
import gsap from "gsap";
import { stepsFromKm } from "./parser";

const REPLY = "You slept 7 hours and 20 minutes last night, a little more than your average this week. Your walks have been shorter since Thursday, though.".split(" ");
const SECONDS = 3.6;
const FIRST = 0.4;

const firstWord = (clock: number, at: number) => (clock < at ? `Waiting, ${clock.toFixed(1)} seconds` : `First word after ${at} seconds`);

function Streaming() {
  const [words, setWords] = useState(REPLY.length);
  const [clock, setClock] = useState(SECONDS);
  const tween = useRef<gsap.core.Tween | null>(null);
  useEffect(() => () => void tween.current?.kill(), []);

  const play = () => {
    tween.current?.kill();
    const state = { t: 0 };
    tween.current = gsap.to(state, {
      t: SECONDS,
      duration: SECONDS,
      ease: "none",
      onUpdate: () => {
        setClock(state.t);
        setWords(state.t < FIRST ? 0 : 1 + Math.floor(((state.t - FIRST) / (SECONDS - FIRST)) * (REPLY.length - 1)));
      },
    });
  };
  const finished = words >= REPLY.length;

  return (
    <div className="demo">
      <div className="pair">
        <div>
          <b>Through API Gateway</b>
          <p>{finished ? REPLY.join(" ") : <span className="wait">Nothing yet</span>}</p>
          <small>{firstWord(clock, SECONDS)}</small>
        </div>
        <div>
          <b>Through its own Lambda URL</b>
          <p>{words ? REPLY.slice(0, words).join(" ") : <span className="wait">Nothing yet</span>}</p>
          <small>{firstWord(clock, FIRST)}</small>
        </div>
      </div>
      <div className="row">
        <button onClick={play}>Send the same question to both</button>
        <span>Both finish together. The times are examples, not measurements.</span>
      </div>
    </div>
  );
}

function Duplicate() {
  const [byAmount, setByAmount] = useState(false);
  return (
    <div className="demo">
      <div className="choice" role="group" aria-label="How to spot a duplicate">
        <button aria-pressed={!byAmount} onClick={() => setByAmount(false)}>
          Match category and amount
        </button>
        <button aria-pressed={byAmount} onClick={() => setByAmount(true)}>
          Match date and amount
        </button>
      </div>
      <ul className="bills">
        <li>
          <span>
            Hand soap, groceries <small>typed by hand</small>
          </span>
          <b>₹240</b>
        </li>
        <li className={byAmount ? "gone" : undefined}>
          <span>
            Hand soap, shopping <small>{byAmount ? "from the journal, skipped" : "from the journal"}</small>
          </span>
          <b>₹240</b>
        </li>
        <li className="total" role="status">
          <span>Spent today</span>
          <b>{byAmount ? "₹240" : "₹480, which is wrong"}</b>
        </li>
      </ul>
    </div>
  );
}

function Steps() {
  const [km, setKm] = useState(4);
  const [height, setHeight] = useState(170);
  return (
    <div className="demo sliders">
      <label>
        <span>
          Claude reads <b>{km} km</b>
        </span>
        <input type="range" min={0.5} max={15} step={0.5} value={km} onChange={(e) => setKm(Number(e.target.value))} />
      </label>
      <label>
        <span>
          The profile says <b>{height} cm</b>
        </span>
        <input type="range" min={140} max={205} value={height} onChange={(e) => setHeight(Number(e.target.value))} />
      </label>
      <p>
        Code saves <output>{stepsFromKm(km, height).toLocaleString("en-IN")} steps</output>
      </p>
      <code>
        {(km * 1000).toLocaleString("en-IN")} m ÷ ({(height / 100).toFixed(2)} m × 0.415 stride)
      </code>
    </div>
  );
}

function Keys() {
  return (
    <div className="demo keys">
      <code>userId = claims.sub</code>
      <table>
        <thead>
          <tr>
            <th scope="col">Table</th>
            <th scope="col">Partition key</th>
            <th scope="col">Sort key</th>
          </tr>
        </thead>
        <tbody>
          {[
            ["Tasks", "taskId"],
            ["HabitLogs", "dateHabitType"],
            ["Expenses", "expenseId"],
          ].map(([table, sort]) => (
            <tr key={table}>
              <th scope="row">{table}</th>
              <td>
                <code>userId</code>
              </td>
              <td>
                <code>{sort}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PROBLEMS: { title: string; text: string; demo?: ReactNode }[] = [
  {
    title: "Replies would not stream",
    text: "API Gateway holds a whole reply until it is finished, so the assistant said nothing for a while and then everything at once. I moved that one function to its own Lambda URL. The cost is that it sits outside the API’s sign-in check, so it has to verify tokens itself before it sends the first word.",
    demo: <Streaming />,
  },
  {
    title: "One purchase, two expenses",
    text: "Someone adds an expense by hand under groceries, then mentions it in the journal, and Claude files it again under shopping. Comparing categories would miss that, so the check compares the date and the amount. The trade-off: a different purchase for exactly the same amount on the same day is skipped too.",
    demo: <Duplicate />,
  },
  {
    title: "Models are unreliable at sums",
    text: "Claude reports only the distance it read. Code turns that into steps, using the person’s height. Streaks and budget forecasts work the same way: the assistant is handed finished numbers and told not to calculate its own.",
    demo: <Steps />,
  },
  {
    title: "New users were sent back to the start",
    text: "Four parts of the app asked for the same profile, so I added a four-second cache. Then someone would finish setup, the cache would hand back their old profile, and setup would open again. Now any save clears the cache.",
  },
  {
    title: "Keeping people’s data apart",
    text: "Every table’s key starts with the user ID, and that ID only ever comes from the verified sign-in token. A request has nowhere to put somebody else’s, so there is no permission check to forget.",
    demo: <Keys />,
  },
];

export default function Problems() {
  return (
    <section className="w probs">
      <h2>Problems worth explaining</h2>
      <dl>
        {PROBLEMS.map((p) => (
          <div key={p.title}>
            <dt>{p.title}</dt>
            <dd>
              <p>{p.text}</p>
              {p.demo}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
