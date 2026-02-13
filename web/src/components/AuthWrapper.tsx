import { useEffect, useState } from "react";
import { api } from "../api.js";
import { AuthGate } from "./AuthGate.js";

interface AuthWrapperProps {
  children: React.ReactNode;
}

export function AuthWrapper({ children }: AuthWrapperProps) {
  const [authStatus, setAuthStatus] = useState<"loading" | "authenticated" | "unauthenticated">("loading");

  useEffect(() => {
    let cancelled = false;

    async function check() {
      const params = new URLSearchParams(window.location.search);
      const tokenFromUrl = params.get("token");

      if (tokenFromUrl) {
        try {
          const res = await api.validateToken(tokenFromUrl);
          if (cancelled) return;
          if (res.ok) {
            // Server set cookie; redirect to clean URL
            const url = new URL(window.location.href);
            url.searchParams.delete("token");
            window.history.replaceState({}, "", url.toString());
            setAuthStatus("authenticated");
            return;
          }
        } catch {
          if (cancelled) return;
          setAuthStatus("unauthenticated");
          return;
        }
      }

      try {
        await api.checkAuth();
        if (cancelled) return;
        setAuthStatus("authenticated");
      } catch {
        if (cancelled) return;
        setAuthStatus("unauthenticated");
      }
    }

    check();
    return () => { cancelled = true; };
  }, []);

  if (authStatus === "loading") {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-cc-bg">
        <div className="w-8 h-8 border-2 border-cc-primary/30 border-t-cc-primary rounded-full animate-spin" />
      </div>
    );
  }

  if (authStatus === "unauthenticated") {
    return (
      <AuthGate
        onAuthenticated={() => setAuthStatus("authenticated")}
      />
    );
  }

  return <>{children}</>;
}
