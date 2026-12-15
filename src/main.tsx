import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./app/App";
import { registerMediaCacheSw } from "./features/media/mediaCacheSw";

registerMediaCacheSw();

const CHUNK_RE =
  /Loading chunk|dynamically imported module|Failed to fetch|Importing a module script failed|error loading/i;
const CHUNK_RELOAD = "cadence:lazy-route-reload";
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? "");
  if (!CHUNK_RE.test(reason) || sessionStorage.getItem(CHUNK_RELOAD)) return;
  event.preventDefault();
  sessionStorage.setItem(CHUNK_RELOAD, "1");
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
