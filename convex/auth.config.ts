import { convexAuthProvider } from "@convex-dev/auth/server";
import type { AuthConfig } from "convex/server";

const legacyIssuer = process.env.CONVEX_SITE_URL;
if (legacyIssuer === undefined || legacyIssuer === "") {
  throw new Error(
    "CONVEX_SITE_URL is required for legacy Convex Auth sessions"
  );
}

export default {
  providers: [
    {
      domain: legacyIssuer,
      applicationID: "convex",
    },
    convexAuthProvider(),
  ],
} satisfies AuthConfig;
