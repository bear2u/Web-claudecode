import { useState } from "react";
import { api } from "../api.js";

interface AuthGateProps {
  onAuthenticated: () => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.validateToken(token);
      onAuthenticated();
    } catch {
      setError("Invalid token");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-cc-bg p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <img src="/logo.svg" alt="Companion" className="w-16 h-16 mx-auto mb-4" />
          <h1 className="text-xl font-semibold text-cc-fg">The Vibe Companion</h1>
          <p className="text-sm text-cc-muted mt-2">
            Enter your access token to continue
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Access token"
            className="w-full px-4 py-3 rounded-lg bg-cc-input-bg border border-cc-border text-cc-fg placeholder:text-cc-muted focus:outline-none focus:border-cc-primary/50"
            autoFocus
            required
          />
          {error && (
            <p className="text-sm text-cc-error">{error}</p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-lg bg-cc-primary hover:bg-cc-primary-hover text-white font-medium disabled:opacity-50 transition-colors"
          >
            {loading ? "Checking..." : "Continue"}
          </button>
        </form>

        <p className="text-xs text-cc-muted text-center mt-6">
          Or visit with <code className="px-1 py-0.5 rounded bg-cc-hover text-cc-fg">?token=YOUR_TOKEN</code> in the URL
        </p>
      </div>
    </div>
  );
}
