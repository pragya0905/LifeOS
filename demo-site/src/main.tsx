import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { countVisits } from "./visits";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

countVisits("lifeos", {
  timeline: ".day",
  journal: "#journal",
  three_ways: ".dark",
  assistant: "#assistant",
  problems: ".probs",
  architecture: "#architecture",
  about: "footer",
});
