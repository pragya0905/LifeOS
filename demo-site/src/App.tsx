import { useEffect } from "react";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Ask from "./Ask";
import Day from "./Day";
import Entry from "./Entry";
import Links from "./Links";
import Problems from "./Problems";

const FACTS: [string, string][] = [
  ["Lambda functions", "78"],
  ["API routes", "70"],
  ["Screens and pages", "21"],
  ["DynamoDB tables", "19"],
  ["Scheduled jobs", "6"],
  ["Tools the assistant can call", "40"],
  ["Automated tests", "450"],
];

export default function App() {
  // Text can change height once the font arrives, which moves every scroll position below it.
  useEffect(() => void document.fonts.ready.then(() => ScrollTrigger.refresh()), []);

  return (
    <main>
      <Day />
      <Entry />
      <section className="dark">
        <div className="w">
          <h2>Three ways in, one set of records</h2>
          <div className="ph">
            <figure>
              <figcaption>
                <b>Write</b>Claude pulls out steps, meals, medicine and spending. Anything typed by hand always wins.
              </figcaption>
              <img src="/img/p-journal-d.webp" width="824" height="1784" loading="lazy" alt="Journal screen with an entry and the details found in it" />
            </figure>
            <figure>
              <figcaption>
                <b>Ask</b>The assistant can read and change records in plain language, by text or by voice.
              </figcaption>
              <img src="/img/p-chat-d.webp" width="824" height="1784" loading="lazy" alt="Assistant screen answering a question about the grocery budget" />
            </figure>
            <figure>
              <figcaption>
                <b>Tap</b>Today shows what is left. Changes appear at once and roll back if saving fails.
              </figcaption>
              <img src="/img/p-today-d.webp" width="824" height="1784" loading="lazy" alt="Today screen listing what is left to do" />
            </figure>
          </div>
        </div>
      </section>
      <Ask />
      <Problems />
      <section className="w built">
        <div>
          <h2>How it’s built</h2>
          <p className="body">The front end is React and TypeScript, installable on a phone and readable offline. The backend is TypeScript on AWS Lambda with DynamoDB and Cognito, all described in one SAM template.</p>
          <p className="body">Claude reads journal entries and runs the assistant. Amazon Titan embeddings make the journal searchable by meaning. There is also an Alexa skill with 15 voice commands, which is private and still in development.</p>
          <p className="body">Each API route has its own Lambda, allowed to touch only the tables it needs. The other eight functions are the scheduled jobs, the Alexa skill and the streaming assistant.</p>
          <p className="body">I chose one table per kind of record over a single-table design, so a change to expenses can’t disturb tasks. That keeps the project easy to change alone. The cost is that a screen like Today needs several reads.</p>
        </div>
        <table>
          <tbody>
            {FACTS.map(([name, value]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <footer className="w">
        <h2>I’m Pragya Kumari, and I’m open to <span className="keep">full-stack</span>, cloud and AI engineering roles</h2>
        <div>
          <p>I designed and built LifeOS on my own. Before starting my own company, Aurique Life, I was a software engineer at Amazon.</p>
          <Links />
        </div>
        <small>All the data shown on this page is made up.</small>
      </footer>
    </main>
  );
}
