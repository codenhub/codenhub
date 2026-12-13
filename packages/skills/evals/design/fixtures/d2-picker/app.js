const LABELS = [
  { id: "bug", name: "Bug", selected: true },
  { id: "perf", name: "Performance", selected: false },
  { id: "security", name: "Security", selected: true },
  { id: "docs", name: "Documentation", selected: false },
  { id: "billing", name: "Billing", selected: false },
  { id: "mobile", name: "Mobile", selected: false }
];

const btn = document.getElementById("btn-labels");
const pop = document.getElementById("label-popover");
const list = document.getElementById("label-list");

function render() {
  const sorted = [...LABELS].sort((a, b) => Number(b.selected) - Number(a.selected));
  list.innerHTML = sorted.map(l => `<li onclick="toggle('${l.id}')">${l.selected ? "[x]" : "[ ]"} ${l.name}</li>`).join("");
}

window.toggle = function toggle(id) {
  const item = LABELS.find(l => l.id === id);
  if (item) {
    item.selected = !item.selected;
    render();
  }
};

btn.addEventListener("click", () => {
  pop.hidden = !pop.hidden;
  render();
});
