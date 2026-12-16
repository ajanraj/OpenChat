import {
  useOauth,
  useSignInWithGoogle,
} from "@convex-dev/auth/methods/google/react";
import { useState } from "react";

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

  const start = async () => {
    setIsConnecting(true);
    setError(null);
    try {
      const result = await signIn({
        redirectTo: new URL("/auth", window.location.origin).href,
      });
      if (result.status === "redirect") {
        return;
      }
    } catch {
      // A rejected start and a resolved SDK error both leave the user here.
    }
    setIsConnecting(false);
    setError(startError);
  };

  return {
    start,
    isConnecting,
    error: error ?? getOAuthErrorMessage(flowError),
  };
};
