import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import { useAuth } from "../auth/AuthProvider";
import { Splash } from "../components/Splash";

/**
 * Where the sign-in server sends the browser back to, with a one-time code. The code is
 * swapped for tokens (with the PKCE verifier kept in sessionStorage), then the app
 * goes to the page the user wanted.
 */
export function CallbackPage() {
  const { completeSignIn } = useAuth();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  // React's StrictMode runs effects twice in development; a code can be used only once.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    completeSignIn().then(
      (returnTo) => {
        void navigate(returnTo, { replace: true });
      },
      () => {
        setFailed(true);
      },
    );
  }, [completeSignIn, navigate]);

  if (failed) {
    return (
      <Splash title="Sign-in did not finish">
        <p>The sign-in link may be old or already used.</p>
        <Link className="btn btn-outline" to="/">
          Sign in again
        </Link>
      </Splash>
    );
  }
  return (
    <Splash>
      <p role="status">Signing in...</p>
    </Splash>
  );
}
