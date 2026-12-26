import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="page">
      <header className="page-heading">
        <h1>Page not found</h1>
      </header>
      <section className="empty-tile empty-todos">
        <h2>There is nothing at this address</h2>
        <Link className="btn btn-ink" to="/">
          Go to Today
        </Link>
      </section>
    </div>
  );
}
