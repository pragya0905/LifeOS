// Counts what visitors read and press, without knowing who they are, in the same Google Analytics
// and under the same event names as pragyakumari.com. What people type is never sent.
//
// Open the site once with ?pj=me to leave your own visits out on that browser, or with
// ?pj=visitor to be counted again.

const ANALYTICS_ID = "G-NMQP89346E";
const SEEN_AFTER = 2; // seconds, so scrolling past doesn't count as reading
const AWAY_AFTER = 60_000; // milliseconds without a sign of life: just an open tab

type Details = Record<string, string | number>;

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

function isOwner() {
  const choice = new URLSearchParams(location.search).get("pj");
  try {
    if (choice === "me") localStorage.setItem("pj-owner", "yes");
    if (choice === "visitor") localStorage.removeItem("pj-owner");
    return localStorage.getItem("pj-owner") === "yes";
  } catch {
    return choice === "me"; // Site data is blocked, so it lasts for this page only.
  }
}

function startAnalytics() {
  const queue = (window.dataLayer ??= []);
  // Google's script only accepts the arguments object itself, not an array.
  const gtag: (...args: unknown[]) => void = function () {
    queue.push(arguments);
  };
  gtag("js", new Date());
  gtag("config", ANALYTICS_ID);
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${ANALYTICS_ID}`;
  document.head.append(script);
  return (name: string, details: Details) => gtag("event", name, details);
}

/**
 * `areas` maps a name for the reports to the part of the page it stands for, from top to bottom.
 * `submitted` is the event to send when a form is sent.
 */
export function countVisits(project: string, areas: Record<string, string>, submitted = "project_example_pressed") {
  if (isOwner() || !/(^|\.)pragyakumari\.com$/.test(location.hostname)) return;

  const send = startAnalytics();
  const sections = Object.entries(areas).map(([name, selector]) => ({ name: `${project}_${name}`, selector, seconds: 0, sent: 0 }));
  type Section = (typeof sections)[number];
  const placeOf = (el: Element) => sections.find((s) => el.closest(s.selector))?.name ?? `${project}_menu`;

  // Reading time

  let lastActive = performance.now();
  const active = () => void (lastActive = performance.now());
  for (const type of ["scroll", "pointermove", "pointerdown", "keydown"]) addEventListener(type, active, { passive: true });

  const inView = () => {
    // A short footer never reaches the middle of the screen.
    if (scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 4) return sections.at(-1);
    const middle = innerHeight / 2;
    return sections.find((s) => {
      const box = document.querySelector(s.selector)?.getBoundingClientRect();
      return box && box.top <= middle && box.bottom > middle;
    });
  };
  const sendTime = (s: Section) => {
    if (s.seconds < SEEN_AFTER || s.seconds === s.sent) return;
    send("section_time", { section: s.name, value: s.seconds - s.sent }); // Analytics adds up "value" by itself.
    s.sent = s.seconds;
  };

  let last: Section | undefined;
  setInterval(() => {
    if (document.hidden || performance.now() - lastActive > AWAY_AFTER) return;
    const current = inView();
    if (last && last !== current) sendTime(last);
    last = current;
    if (!current) return;
    current.seconds++;
    if (current.seconds === SEEN_AFTER) send("section_view", { section: current.name });
  }, 1000);
  addEventListener("pagehide", () => sections.forEach(sendTime));
  document.addEventListener("visibilitychange", () => (document.hidden ? sections.forEach(sendTime) : active()));

  // Links and demos

  const pressLink = (link: HTMLAnchorElement) => {
    const from = placeOf(link);
    if (link.pathname.endsWith("_Resume.pdf")) return send("resume_download", { from });
    if (link.hostname === "www.pragyakumari.com") return send("portfolio_click", { from });
    if (link.hostname.endsWith("linkedin.com")) return send("contact_click", { method: "linkedin", from });
    if (link.hostname !== "github.com") return;
    const isRepo = link.pathname.split("/").filter(Boolean).length > 1;
    if (isRepo) send("project_link_clicked", { project, url: link.href, from });
    else send("contact_click", { method: "github", from });
  };

  document.addEventListener(
    "click",
    (e) => {
      // Some buttons press another one for the visitor. Only the real press counts.
      if (!e.isTrusted || !(e.target instanceof Element)) return;
      const pressed = e.target.closest("a[href], button");
      if (pressed instanceof HTMLAnchorElement) pressLink(pressed);
      else if (pressed instanceof HTMLButtonElement && !(pressed.form && pressed.type === "submit")) {
        send("project_example_pressed", { project, from: placeOf(pressed) });
      }
    },
    { capture: true },
  );
  document.addEventListener("submit", (e) => send(submitted, { project, from: placeOf(e.target as Element) }), { capture: true });

  // Dragging, sliding and typing count once for each part of the page, however long they go on.
  // Forms are left to the submit event above.
  const used = new Set<string>();
  const use = (e: Event) => {
    if (!(e.target instanceof Element) || !e.target.closest("[role=slider], input, textarea") || e.target.closest("form")) return;
    if (e instanceof KeyboardEvent && e.key === "Tab") return;
    const from = placeOf(e.target);
    if (used.has(from)) return;
    used.add(from);
    send("project_example_pressed", { project, from });
  };
  document.addEventListener("pointerdown", use, { capture: true });
  document.addEventListener("keydown", use, { capture: true });
}
