const messages = document.getElementById("messages");
const form = document.getElementById("chat-form");
const promptInput = document.getElementById("prompt");

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!promptInput.value.trim()) return;
  const div = document.createElement("div");
  div.className = "msg user";
  div.textContent = promptInput.value;
  messages.appendChild(div);
  promptInput.value = "";
  messages.scrollTop = messages.scrollHeight;
});
