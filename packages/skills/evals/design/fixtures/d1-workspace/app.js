const ISSUES = [
  { id: "OPS-142", title: "Webhook retries pile up when billing API stalls", status: "Triage", priority: "Urgent", owner: "Elena", dueDate: null, age: "14m" },
  { id: "OPS-139", title: "CSV export drops UTF-8 BOM on Windows Excel", status: "Todo", priority: "High", owner: "Mateo", dueDate: "2026-12-20", age: "3h" },
  { id: "OPS-134", title: "Session cookie expires mid-upload on slow cellular", status: "In Progress", priority: "Medium", owner: "Priya", dueDate: null, age: "2d" }
];

const list = document.getElementById("list");
const detail = document.getElementById("detail");
const filter = document.getElementById("filter");

function render(items) {
  list.innerHTML = items.map(item => `
    <div class="card" onclick="select('${item.id}')">
      <div>${item.id} · ${item.title}</div>
      <div><span class="badge">${item.status}</span> <span class="badge">${item.priority}</span> <span class="badge">${item.owner}</span></div>
    </div>
  `).join("");
}

window.select = function select(id) {
  const item = ISSUES.find(x => x.id === id);
  detail.innerHTML = item ? `<h2>${item.title}</h2><p>${item.status}</p>` : "";
};

filter.addEventListener("input", () => {
  const q = filter.value.toLowerCase();
  render(ISSUES.filter(x => x.title.toLowerCase().includes(q)));
});

render(ISSUES);
