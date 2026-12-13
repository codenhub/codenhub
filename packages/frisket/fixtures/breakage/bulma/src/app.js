document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".navbar-burger").forEach((el) => {
    el.addEventListener("click", () => {
      el.classList.toggle("is-active");
      document.getElementById(el.dataset.target).classList.toggle("is-active");
    });
  });
  document.querySelectorAll(".js-modal-trigger").forEach((trigger) => {
    trigger.addEventListener("click", () => {
      document.getElementById(trigger.dataset.target).classList.add("is-active");
      document.documentElement.classList.add("is-clipped");
    });
  });
  document.querySelectorAll(".dropdown-trigger button").forEach((button) => {
    button.addEventListener("click", () => button.closest(".dropdown").classList.toggle("is-active"));
  });
});
