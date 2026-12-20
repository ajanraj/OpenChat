import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useUser } from "@/providers/user-provider";

/**
 * Guards a page that needs a signed-in user and returns whether it may render.
 * Opening the page signed out redirects to /auth. Signing out while on the page
 * (Log out, Delete account, the avatar menu) redirects home instead, the same
 * place every sign-out control sends the user, so the two redirects never race.
 */
export const useRequireSignedIn = (): boolean => {
  const { user, isLoading } = useUser();
  const router = useRouter();
  const wasSignedIn = useRef(false);
  // UserProvider already answers null for anonymous profiles.
  const isSignedIn = user !== null;

  useEffect(() => {
    if (isSignedIn) {
      wasSignedIn.current = true;
      return;
    }
    if (isLoading) {
      return;
    }
    void router.navigate({ to: wasSignedIn.current ? "/" : "/auth" });
  }, [isSignedIn, isLoading, router]);

  return isSignedIn;
};
