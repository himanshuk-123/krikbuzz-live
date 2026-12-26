import "@fontsource/barlow/400.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

// Only for the built app: while developing, a cached copy would hide your changes.
if (import.meta.env.PROD) void navigator.serviceWorker?.register("/sw.js").catch(() => {}); // blocked: the app still works online

createRoot(document.getElementById("root")!).render(<App />);
