import clsx from "clsx";

const variants = { primary: "btn-primary", ghost: "btn-ghost" };

export function Button({
  variant = "primary",
  disabled = false,
  loading = false,
  block = false,
  isOn = false,
  children,
}) {
  return (
    <button className={clsx("btn", variants[variant], { disabled, loading, block, active: isOn })} disabled={disabled}>
      {children}
    </button>
  );
}
