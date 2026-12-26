import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold tracking-wide text-teal">PetLens</p>
      <h1 className="mt-3 text-4xl font-semibold text-navy">Research data submission</h1>
      <p className="mt-4 max-w-2xl text-base leading-7 text-muted">
        Submit institutional gait research, or share a dog video as an owner. Files stay in PetLens storage. PostgreSQL remains the record of each submission.
      </p>
      <div className="mt-10 grid gap-4 md:grid-cols-2">
        <Link href="/researcher" className="border border-line bg-white p-6 hover:border-navy">
          <h2 className="text-xl font-semibold text-navy">Researcher / Organization</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Create a research submission, upload videos and documents, and follow review status.</p>
        </Link>
        <Link href="/owner" className="border border-line bg-white p-6 hover:border-navy">
          <h2 className="text-xl font-semibold text-navy">Dog Owner</h2>
          <p className="mt-2 text-sm leading-6 text-muted">A shorter form for walking, running, mobility, or another dog video.</p>
        </Link>
      </div>
      <div className="mt-8 flex flex-wrap gap-4 text-sm">
        <Link className="text-teal underline" href="/data-center">Data Center</Link>
        <Link className="text-teal underline" href="/admin">Administration</Link>
      </div>
    </main>
  );
}
