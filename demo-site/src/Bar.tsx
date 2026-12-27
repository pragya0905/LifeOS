import Links from "./Links";

const SECTIONS: [string, string][] = [
  ["Timeline", "#timeline"],
  ["Journal", "#journal"],
  ["Assistant", "#assistant"],
  ["Architecture", "#architecture"],
];

export default function Bar() {
  return (
    <div className="bar">
      <div className="who">
        <p>
          LifeOS <span>by Pragya Kumari</span>
        </p>
        <nav aria-label="Pragya’s links">
          <Links />
        </nav>
      </div>
      <nav className="jump" aria-label="Sections">
        <ul>
          {SECTIONS.map(([name, href]) => (
            <li key={name}>
              <a href={href}>{name}</a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
