import { useEffect } from "react";
import { Outlet, useLocation } from "react-router";

import { useAuth } from "../auth/AuthProvider";
import { Button } from "../ui/Button";
import { Splash } from "./Splash";

/** Shows the pages inside it only to a signed-in user; anyone else goes to sign-in. */
export function RequireAuth() {
  const { status, signIn } = useAuth();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;

  useEffect(() => {
    if (status === "signedOut") signIn(here);
  }, [status, signIn, here]);

  if (status === "signedIn") return <Outlet />;
  if (status === "error") {
    return (
      <Splash title="Sign-in is not available">
        <p>The sign-in service could not be reached. Try again in a moment.</p>
        <Button
          onClick={() => {
            signIn(here);
          }}
        >
          Try again
        </Button>
      </Splash>
    );
  }
  return (
    <Splash>
      <p role="status">{status === "loading" ? "Loading..." : "Going to the sign-in page..."}</p>
    </Splash>
  );
}
