import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import gsap from "gsap";
import { Draggable } from "gsap/Draggable";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { assignLanes, DAY_MINUTES, formatDuration } from "../../frontend/src/lib/timeline";
import { PROOF } from "./facts";
import { clashesAt, DAY, FREE, hm, LAST_START, listNames, NOW, suggestedStart, TASK, timesOf } from "./schedule";
import { REDUCED, useMedia, usePageWidth } from "./useMedia";

gsap.registerPlugin(useGSAP, Draggable, ScrollTrigger);

const SNAP = 15;
// Height of the bar above the pinned day; matches --bar-h in styles.css.
const BAR = 60;
// A gap that has already begun is counted from now, not from when it started.
const shownGaps = FREE.map((g) => (g.startMin < NOW && g.endMin > NOW ? { ...g, startMin: NOW } : g));
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export default function Day() {
  const reduced = useMedia(REDUCED);
  // The day is pinned and moved by scrolling only where it fits on screen in one piece.
  const pinned = useMedia("(min-width: 1000px) and (min-height: 760px)") && !reduced;
  const page = usePageWidth();
  const ppm = page < 1000 ? 1.6 : Math.max(1.82, page / 790);
  const row = pinned ? 66 : 58;
  const minWidth = pinned ? 168 : 150;
  const width = DAY_MINUTES * ppm;
  // Open on the morning, but never so early that the movable task is off screen.
  const offset = Math.round(page < 1000 ? 900 * ppm : Math.max(350 * ppm, 1095 * ppm - page));

  const [start, setStart] = useState(TASK.startMin);
  const startRef = useRef(start);
  const section = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const task = useRef<HTMLDivElement>(null);

  const place = (next: number) => {
    startRef.current = next;
    setStart(next);
  };

  const blocks = useMemo(() => assignLanes(DAY.map((b) => ({ ...b })), minWidth / ppm), [minWidth, ppm]);
  const lanes = Math.max(...blocks.map((b) => b.lane)) + 1;
  const clashes = clashesAt(start);
  const clashIds = new Set(clashes.map((c) => c.id));

  useGSAP(
    () => {
      const el = task.current!;
      gsap.set(el, { x: startRef.current * ppm });
      const [drag] = Draggable.create(el, {
        type: "x",
        bounds: { minX: 0, maxX: LAST_START * ppm },
        liveSnap: { x: (x: number) => Math.round(x / ppm / SNAP) * SNAP * ppm },
        autoScroll: pinned ? 0 : 1,
        cursor: "grab",
        activeCursor: "grabbing",
        zIndexBoost: false,
        onDrag() {
          const next = Math.round(this.x / ppm);
          if (next !== startRef.current) place(next);
        },
      });
      if (pinned) {
        const distance = width - offset - page;
        gsap.to(strip.current, {
          x: -distance,
          ease: "none",
          scrollTrigger: { trigger: section.current, start: `top ${BAR}`, end: `+=${Math.round(distance * 1.1)}`, pin: true, scrub: 0.6, refreshPriority: 1 },
        });
      } else {
        track.current!.scrollLeft = offset;
      }
      return () => drag.kill();
    },
    { dependencies: [pinned, ppm, page], revertOnUpdate: true, scope: section },
  );

  // Once, on arrival: the day runs up to now, then the unplanned task turns up.
  useGSAP(
    () => {
      if (reduced || window.scrollY > 200) return;
      const from = (pinned ? offset : track.current!.scrollLeft) / ppm;
      const sweep = Math.max(NOW - from, 0);
      const seconds = sweep > 60 ? 1.9 : 0;
      const t = gsap.timeline({ delay: 0.25 });
      if (seconds) t.from(".now", { x: -sweep * ppm, duration: seconds, ease: "none" }, 0);
      gsap.utils.toArray<HTMLElement>(".bl:not(.mine)").forEach((el, i) => {
        const begins = blocks[i].startMin;
        if (begins < from - 90) return;
        const at = begins < NOW ? (Math.max(begins - from, 0) / (sweep || 1)) * seconds : seconds + (begins - NOW) / 1100;
        t.from(el, { clipPath: "inset(-3px 110% -3px -3px)", duration: 0.4, ease: "power2.out", clearProps: "clipPath" }, at);
      });
      t.from(".mine, .band", { autoAlpha: 0, duration: 0.3 }, seconds + 0.45).from(".mine", { y: -24, duration: 0.5, ease: "power3.out" }, seconds + 0.45);
    },
    { scope: section },
  );

  const move = (to: number) => {
    const next = gsap.utils.clamp(0, LAST_START, to);
    place(next);
    gsap.to(task.current, { x: next * ppm, duration: reduced ? 0 : 0.45, ease: "power3.out", overwrite: true, onComplete: () => void Draggable.get(task.current!)?.update() });
    if (!pinned) {
      const box = track.current!;
      const left = next * ppm;
      if (left < box.scrollLeft + 16 || left + TASK.minutes * ppm > box.scrollLeft + box.clientWidth - 16) {
        gsap.to(box, { scrollLeft: left - (box.clientWidth - TASK.minutes * ppm) / 2, duration: reduced ? 0 : 0.45, ease: "power3.out" });
      }
    }
  };

  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -SNAP, ArrowDown: -SNAP, ArrowRight: SNAP, ArrowUp: SNAP, PageDown: -60, PageUp: 60 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    move(startRef.current + step);
  };

  const range = `${hm(start)} to ${start === LAST_START ? "midnight" : hm(start + TASK.minutes)}`;
  const verdict = clashes.length ? `Clashes with ${listNames(clashes.map((c) => c.title))}${clashes.length === 1 ? `, which runs until ${hm(clashes[0].endMin)}` : ""}` : start < NOW ? "No clash, but that time has already passed" : "Nothing else is on then";

  return (
    <section className="day" ref={section}>
      <header className="w hd">
        <h1>Your whole day on one line</h1>
        <p>LifeOS keeps tasks, meals, medicine, sleep and money in one place, and fills most of it in from a journal entry. I designed and built it, and it runs on AWS.</p>
        <ul className="proof">
          {PROOF.map(([n, what]) => (
            <li key={what}>
              <b>{n}</b> {what}
            </li>
          ))}
        </ul>
      </header>
      <div className={pinned ? "track big" : "track scrolls"} ref={track} {...(pinned ? {} : { tabIndex: 0, role: "region", "aria-label": "Sample day, scrolls sideways" })}>
        <div className="strip" ref={strip} style={{ width, height: 66 + (lanes + 1) * row + 12, marginLeft: pinned ? -offset : 0 }}>
          {[0, 6, 12, 18].map((h) => (
            <i key={h} className={`zone z${h}`} style={{ left: h * 60 * ppm, width: 360 * ppm }} />
          ))}
          {HOURS.map((h) => (
            <span key={h} className="hour" style={{ left: h * 60 * ppm }}>
              {hm(h * 60)}
            </span>
          ))}
          {shownGaps.map((g) => (
            <span key={g.startMin} className="free" style={{ left: g.startMin * ppm, width: (g.endMin - g.startMin) * ppm }}>
              {formatDuration(g.endMin - g.startMin)} free
            </span>
          ))}
          <i className={clashes.length ? "band bad" : "band"} style={{ left: start * ppm, width: TASK.minutes * ppm }} />
          <span className="now" style={{ left: NOW * ppm }}>
            <b>Now</b>
          </span>
          {blocks.map((b) => (
            <div key={b.id} className={`bl ${b.kind}${clashIds.has(b.id) ? " hit" : ""}`} style={{ left: b.startMin * ppm, width: Math.min(Math.max((b.endMin - b.startMin) * ppm, minWidth), width - b.startMin * ppm) - 4, top: 66 + (b.lane + 1) * row }}>
              <b>{b.title}</b>
              <span>
                {timesOf(b)}
                {b.status ? `, ${b.status.charAt(0).toLowerCase()}${b.status.slice(1)}` : ""}
              </span>
            </div>
          ))}
          <div
            ref={task}
            className={`bl mine${clashes.length ? " hit" : ""}`}
            style={{ width: TASK.minutes * ppm, top: 66 }}
            role="slider"
            tabIndex={0}
            aria-label={`${TASK.title}, start time`}
            aria-valuemin={0}
            aria-valuemax={LAST_START}
            aria-valuenow={start}
            aria-valuetext={`${range}. ${verdict}`}
            onKeyDown={onKey}
          >
            <svg viewBox="0 0 8 16" aria-hidden="true">
              <path d="M2 3v10M6 3v10" />
            </svg>
            <b>{TASK.title}</b>
          </div>
        </div>
      </div>
      <div className="w ctl">
        <div>
          <p className={clashes.length ? "verdict bad" : "verdict"} role="status">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              {clashes.length ? <path d="M10 3 18 17H2ZM10 8v4M10 14.4v.1" /> : <path d="m4 10.5 4 4 8-9" />}
            </svg>
            <span>
              <b>
                {TASK.title}, {range}.
              </b>{" "}
              {verdict}.
            </span>
          </p>
          <p className="hint">Drag it or use the buttons; the app’s own code checks for clashes. {pinned ? "Scroll to move through the day." : "Swipe the line to see the rest of the day."}</p>
        </div>
        <div className="btns">
          <button className="main" onClick={() => move(suggestedStart())}>
            Find a gap
          </button>
          <button onClick={() => move(startRef.current - SNAP)} disabled={start === 0}>
            15 min earlier
          </button>
          <button onClick={() => move(startRef.current + SNAP)} disabled={start === LAST_START}>
            15 min later
          </button>
        </div>
      </div>
    </section>
  );
}
