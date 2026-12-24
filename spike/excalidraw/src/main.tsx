// recorded before anything else loads, used for the load-time measurement
(window as unknown as { __t0: number }).__t0 = performance.now();

import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./index.css";
import App from "./App.tsx";

// no StrictMode: double renders would skew the measurements
createRoot(document.getElementById("root")!).render(<App />);
