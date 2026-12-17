import { createFileRoute, Link, Navigate } from "@tanstack/react-router";

import { HeaderGoBack } from "@/components/header-go-back";
import { Button } from "@/components/ui/button";
import { TextHoverEffect } from "@/components/ui/text-hover-effect";
import { useGoogleSignIn } from "@/integrations/convex/auth-hooks";
import { APP_NAME } from "@/lib/config/constants";
import { useUser } from "@/providers/user-provider";

const LoginPage = () => {
  const { user, isLoading } = useUser();
  const { start, isConnecting, error } = useGoogleSignIn();

  // The SDK finishes the callback before Convex confirms the session and the
  // server resolves the account. Never redirect on a URL parameter alone.
  if (user !== null) {
    return <Navigate replace to="/" />;
  }

  return (
    <div className="flex h-dvh flex-col bg-background">
      <HeaderGoBack href="/" showControls={false} />

      <main className="flex flex-1 flex-col items-center justify-center px-4 sm:px-6">
        <div className="w-full max-w-md space-y-8">
          <div className="text-center">
            <h1 className="mb-5 text-xl font-bold text-foreground">
              Welcome to{" "}
              <span className="-mt-1 ml-1.5 inline-block text-3xl">
                {APP_NAME}
              </span>
            </h1>
            <p className="mt-3 text-muted-foreground">
              {isLoading
                ? "Checking your session…"
                : "Sign in to send messages and save your chats."}
            </p>
          </div>
          {error !== null && error !== "" ? (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              <span role="alert">{error}</span>
              <a href="/" className="ml-2 underline">
                Go back
              </a>
            </div>
          ) : null}
          <div className="mt-8">
            <div className="mx-auto w-full max-w-sm">
              <output className="sr-only">
                {isConnecting ? "Connecting to Google…" : ""}
              </output>
              <Button
                className="h-14 w-full text-lg"
                aria-busy={isLoading || isConnecting}
                disabled={isLoading || isConnecting}
                onClick={() => {
                  void start();
                }}
                size="lg"
                variant="secondary"
              >
                <img
                  alt="Google logo"
                  className="mr-3 size-6"
                  height={24}
                  src="https://www.google.com/favicon.ico"
                  width={24}
                />
                <span>
                  {isConnecting ? "Connecting…" : "Continue with Google"}
                </span>
              </Button>
            </div>
            <div className="mt-6 text-center text-sm text-muted-foreground/60">
              <p>
                By continuing, you agree to our{" "}
                <Link
                  className="text-muted-foreground hover:text-foreground"
                  to="/terms"
                >
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link
                  className="text-muted-foreground hover:text-foreground"
                  to="/privacy"
                >
                  Privacy Policy
                </Link>
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="py-6 text-center text-sm text-muted-foreground" />

      {/* Text hover effect overlay */}
      <div className="fixed right-0 bottom-0 left-0 z-50 hidden h-40 items-center justify-center overflow-hidden pt-15 md:flex">
        <div className="h-[250px] w-[1000px]">
          <TextHoverEffect text="oschat" />
        </div>
      </div>
    </div>
  );
};

export const Route = createFileRoute("/auth/")({
  component: LoginPage,
});
