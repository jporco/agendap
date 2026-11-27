// Runs before the first paint; blocked preference storage keeps the normal defaults.
try {
  var agendaMonitor = location.pathname.replace(/\/+$/, "") === "/monitor";
  var agendaTheme = localStorage.getItem(agendaMonitor ? "agenda-monitor-theme" : "agenda-theme");
  document.documentElement.dataset.theme = agendaTheme === "dark" || (agendaMonitor && agendaTheme !== "light") ? "dark" : "light";
} catch (_) {
  document.documentElement.dataset.theme = location.pathname.replace(/\/+$/, "") === "/monitor" ? "dark" : "light";
}
