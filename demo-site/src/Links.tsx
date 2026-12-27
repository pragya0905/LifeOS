const LINKS: [string, string][] = [
  ["Resume", "https://www.pragyakumari.com/resume/Pragya_Kumari_Resume.pdf"],
  ["Portfolio", "https://www.pragyakumari.com/"],
  ["LinkedIn", "https://www.linkedin.com/in/pragya58/"],
  ["Source code", "https://github.com/pragya0905/LifeOS"],
];

export default function Links() {
  return (
    <ul className="links">
      {LINKS.map(([name, href]) => (
        <li key={name}>
          <a href={href}>{name}</a>
        </li>
      ))}
    </ul>
  );
}
