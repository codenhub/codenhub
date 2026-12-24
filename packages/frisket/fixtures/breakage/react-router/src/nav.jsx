export function Nav() {
  return (
    <nav>
      <NavLink to="/" end className="link">
        Home
      </NavLink>
      <NavLink to="/orders" className="link">
        Orders
      </NavLink>
    </nav>
  );
}
