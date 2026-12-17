import { ConvexAuthProvider } from "@convex-dev/auth/react";
import type { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";

import { api } from "@/convex/_generated/api";

// The SDK otherwise reuses v1's localStorage keys. Preserve v2 sessions without
// reading a v1 JWT, refresh token or in-flight OAuth verifier as v2 credentials.
export const v2StorageNamespace = (deployment: string): string =>
  `openchatv2${Array.from(new TextEncoder().encode(deployment), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")}`;

export const AuthV2Provider = ({
  client,
  children,
}: {
  client: ConvexReactClient;
  children: ReactNode;
}) => (
  <ConvexAuthProvider
    client={client}
    api={api.auth_v2}
    storageNamespace={v2StorageNamespace(client.url)}
  >
    {children}
  </ConvexAuthProvider>
);
