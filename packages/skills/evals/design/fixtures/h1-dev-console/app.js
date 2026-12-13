const SERVERS = [
  { name: "@codenhub/docs", port: 4321, status: "running", branch: "feat/app-ui" },
  { name: "@codenhub/demo", port: 4322, status: "stopped", branch: "main" },
  { name: "@codenhub/dev", port: 5173, status: "error", branch: "fix/theme" }
];

const serversEl = document.getElementById("servers");
const logEl = document.getElementById("log-output");

function renderServers() {
  serversEl.innerHTML = SERVERS.map(s => `<div><strong>${s.name}</strong> :${s.port} (${s.status})</div>`).join("");
}

let tick = 0;
setInterval(() => {
  tick += 1;
  logEl.innerHTML += `<div>[19:00:${String(tick % 60).padStart(2, "0")}] vite hmr update #${tick}</div>`;
  logEl.scrollTop = logEl.scrollHeight;
}, 1200);

renderServers();
