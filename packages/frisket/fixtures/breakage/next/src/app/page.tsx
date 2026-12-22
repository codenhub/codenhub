export default function Page() {
  return (
    <main>
      <nav className="nav">
        <Link href="/">Home</Link>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            Account <ChevronDown size={16} />
          </DropdownMenu.Trigger>
        </DropdownMenu.Root>
      </nav>
      <section className="card">
        <Image src="/logo.png" alt="Logo" width={64} height={64} />
      </section>
    </main>
  );
}
