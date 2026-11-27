import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./fit.css";
import "./login.css";
import "./agenda.css";
import "./coordination.css";
import "./servicePicker.css";

const path = window.location.pathname.replace(/\/+$/, "") || "/";
document.documentElement.dataset.app = path === "/monitor" ? "monitor" : "agenda";
const legacyMonitor =
  new URLSearchParams(window.location.search).get("monitor") === "1";
const root = createRoot(document.getElementById("root")!);
if (legacyMonitor && path !== "/monitor") {
  window.location.replace("/monitor");
} else if (path === "/monitor") {
  void import("./monitor/MonitorPage").then(({ default: MonitorPage }) => {
    root.render(
      <React.StrictMode>
        <MonitorPage />
      </React.StrictMode>,
    );
  });
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
