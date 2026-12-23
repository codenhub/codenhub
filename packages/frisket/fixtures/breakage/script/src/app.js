const byId = (id) => document.getElementById(id);

document.documentElement.dir = navigator.language.startsWith("ar") ? "rtl" : "ltr";
byId("card").draggable = true;

const orders = byId("orders");

orders.createTHead().textContent = "Orders";
for (const order of ["1001", "1002"]) {
  orders.insertRow().insertCell().textContent = order;
}
byId("save").onclick = (event) => {
  event.currentTarget.disabled = true;
};
