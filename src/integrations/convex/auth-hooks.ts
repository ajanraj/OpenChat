import {
  useOauth,
  useSignInWithGoogle,
} from "@convex-dev/auth/methods/google/react";
import { useEffect, useState } from "react";

import { api } from "@/convex/_generated/api";

const startError = "Couldn't start Google sign-in. Please try again.";

const getOAuthErrorMessage = (
  flowError: ReturnType<typeof useOauth>["flowError"]
): string | null => {
  if (flowError === null) {
    return null;
  }
  return flowError.error === "ACCESS_DENIED"
    ? "Google sign-in was cancelled."
    : "Google sign-in couldn't finish. Try again or go back.";
};

/** All Google starts return to /auth, never a draft URL or Composio's /auth/callback. */
export const useGoogleSignIn = () => {
  const { signIn } = useSignInWithGoogle(api.auth_v2);
  const { flowError } = useOauth();
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Back can restore this exact document after redirecting to Google, with
  // React's state intact. Only reset for a restored page, not an initial load.
  useEffect(() => {
    const resetOnRestore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setIsConnecting(false);
      }
    };
    window.addEventListener("pageshow", resetOnRestore);
    return () => {
      window.removeEventListener("pageshow", resetOnRestore);
    };
  }, []);

  const start = async () => {
    setIsConnecting(true);
    setError(null);
    let failure: "no_redirect" | "exception" = "no_redirect";
    try {
      const result = await signIn({
        redirectTo: new URL("/auth", window.location.origin).href,
      });
      if (result.status === "redirect") {
        return;
      }
    } catch {
      failure = "exception";
    }
    // This is deliberately fixed text and an allowlisted stage only. SDK
    // results and exceptions can contain the provider URL or private values.
    console.warn("Google sign-in did not start.", failure);
    setIsConnecting(false);
    setError(startError);
  };

  return {
    start,
    isConnecting,
    error: error ?? getOAuthErrorMessage(flowError),
  };
};
