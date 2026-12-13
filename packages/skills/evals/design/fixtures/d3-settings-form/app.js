const KEYS = [
  { id: "key_live_81a", name: "CI Deploy" },
  { id: "key_live_94f", name: "Read-only Analytics" }
];

const list = document.getElementById("keys");
function renderKeys() {
  list.innerHTML = KEYS.map(k => `<li>${k.name} (${k.id}) <button onclick="revoke('${k.id}')">Revoke</button></li>`).join("");
}
window.revoke = function revoke(id) {
  if (confirm("Are you sure?")) {
    const idx = KEYS.findIndex(k => k.id === id);
    if (idx !== -1) KEYS.splice(idx, 1);
    renderKeys();
  }
};
renderKeys();
