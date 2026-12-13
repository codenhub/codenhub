const ARTICLES = [
  {
    id: "art-1",
    tab: "all",
    title: "Perceptual Color Spaces for Adaptive Interfaces",
    source: "Journal of UI Systems",
    minutes: "7 min",
    tags: ["Color", "OKLCH"],
    body: "Perceptual spaces keep lightness steps uniform across hues when building light, dark, and increased-contrast scales.",
  },
  {
    id: "art-2",
    tab: "reading",
    title: "Spatial Continuity in Multi-Layer Overlays",
    source: "Human Factors Review",
    minutes: "5 min",
    tags: ["Motion", "Layers"],
    body: "Short ease-out dismissals and predictable Escape stacking keep deep reading flows calm and reversible.",
  },
  {
    id: "art-3",
    tab: "clips",
    title: "Optical Elevation on Light Surfaces",
    source: "Design Engineering Notes",
    minutes: "4 min",
    tags: ["Surfaces", "Craft"],
    body: "A recessed ground paired with white raised panels, 1px hairline rings, and tight contact shadows separates layers without heavy borders.",
  },
];

let activeTab = "all";
const historyStack = ["all"];

function render() {
  const query = document.getElementById("omnibox").value.trim().toLowerCase();
  const list = ARTICLES.filter((a) => (activeTab === "all" || a.tab === activeTab) && a.title.toLowerCase().includes(query));
  const feed = document.getElementById("feed");
  feed.innerHTML = list
    .map(
      (a) => `
      <article class="card">
        <div><span class="meta-pill">${a.source}</span><span class="meta-pill">${a.minutes}</span></div>
        <h3>${a.title}</h3>
        <p>${a.body}</p>
        <button type="button" class="open-btn" data-id="${a.id}">Open reader</button>
      </article>`,
    )
    .join("");
}

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    btn.classList.add("active");
    activeTab = btn.dataset.tab;
    historyStack.push(activeTab);
    render();
  });
});

document.getElementById("omnibox").addEventListener("input", render);

document.getElementById("back-btn").addEventListener("click", () => {
  if (historyStack.length > 1) {
    historyStack.pop();
    activeTab = historyStack[historyStack.length - 1];
    render();
  }
});

document.getElementById("feed").addEventListener("click", (e) => {
  const btn = e.target.closest(".open-btn");
  if (!btn) return;
  const item = ARTICLES.find((a) => a.id === btn.dataset.id);
  if (!item) return;
  document.getElementById("modal-title").textContent = item.title;
  document.getElementById("modal-body").textContent = item.body;
  document.getElementById("note-draft").value = "";
  document.getElementById("modal-backdrop").hidden = false;
});

document.getElementById("info-btn").addEventListener("click", () => {
  const pop = document.getElementById("info-popover");
  pop.hidden = !pop.hidden;
});

document.getElementById("close-modal").addEventListener("click", () => {
  document.getElementById("modal-backdrop").hidden = true;
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.getElementById("info-popover").hidden = true;
    document.getElementById("modal-backdrop").hidden = true;
  }
});

render();
