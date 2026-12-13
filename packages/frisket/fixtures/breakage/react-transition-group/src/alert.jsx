export function Alert({ show, children }) {
  const ref = useRef(null);

  return (
    <CSSTransition in={show} nodeRef={ref} timeout={300} classNames="alert" unmountOnExit>
      <div ref={ref} className="alert">
        {children}
      </div>
    </CSSTransition>
  );
}
