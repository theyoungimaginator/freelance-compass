import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in · ClientRank" },
      { name: "description", content: "Sign in or create your ClientRank account." },
      { property: "og:title", content: "Sign in · ClientRank" },
      { property: "og:description", content: "Sign in or create your ClientRank account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

const credentials = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
  password: z.string().min(8, "Use at least 8 characters").max(72, "Use at most 72 characters"),
});

type Mode = "signin" | "signup" | "forgot";

function AuthPage() {
  const navigate = Route.useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Already signed in: go straight to the app.
  useEffect(() => {
    void getSupabase()
      ?.auth.getSession()
      .then(({ data }) => {
        if (data.session) void navigate({ to: "/app/today", replace: true });
      });
  }, [navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const supabase = getSupabase();
    if (!supabase) return;

    if (mode === "forgot") {
      const parsed = credentials.shape.email.safeParse(email);
      if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Enter a valid email address");
      setBusy(true);
      const res = await supabase.auth.resetPasswordForEmail(parsed.data, { redirectTo: `${window.location.origin}/reset-password` });
      setBusy(false);
      if (res.error) return setError(res.error.message);
      return setNotice("If that address has an account, a reset link is on its way.");
    }

    const parsed = credentials.safeParse({ email, password });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check your details");
    setBusy(true);
    if (mode === "signin") {
      const res = await supabase.auth.signInWithPassword(parsed.data);
      setBusy(false);
      if (res.error) return setError(res.error.message);
      void navigate({ to: "/app/today", replace: true });
    } else {
      const res = await supabase.auth.signUp({ ...parsed.data, options: { emailRedirectTo: `${window.location.origin}/auth` } });
      setBusy(false);
      if (res.error) return setError(res.error.message);
      if (res.data.session) void navigate({ to: "/app/today", replace: true });
      else setNotice("Check your inbox and confirm your email address, then sign in.");
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link to="/" className="mb-6">
        <Logo className="text-base" />
      </Link>
      <div className="w-full max-w-sm rounded-lg border bg-card p-5">
        {!isSupabaseConfigured ? (
          <div className="space-y-3 text-center">
            <h1 className="text-lg font-semibold">Sign-in is not connected yet</h1>
            <p className="text-muted-foreground">Add the Supabase project URL and publishable key to turn on accounts. Until then you can explore the sample data.</p>
            <Button asChild>
              <Link to="/app/today">Explore sample data</Link>
            </Button>
          </div>
        ) : (
          <>
            <h1 className="sr-only">{mode === "signup" ? "Create your account" : mode === "forgot" ? "Reset your password" : "Sign in"}</h1>
            {mode === "forgot" ? (
              <p className="mb-4 font-medium">Reset your password</p>
            ) : (
              <Tabs value={mode} onValueChange={(v) => { setMode(v as Mode); setError(null); setNotice(null); }} className="mb-4">
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="signin">Sign in</TabsTrigger>
                  <TabsTrigger value="signup">Create account</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            <form className="space-y-3" onSubmit={(e) => void submit(e)} noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="auth-email">Email</Label>
                <Input id="auth-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={255} required />
              </div>
              {mode === "forgot" ? null : (
                <div className="space-y-1.5">
                  <Label htmlFor="auth-password">Password</Label>
                  <Input
                    id="auth-password"
                    type="password"
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={72}
                    required
                  />
                </div>
              )}
              {error ? <p role="alert" className="text-destructive">{error}</p> : null}
              {notice ? <p role="status" className="text-primary">{notice}</p> : null}
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "One moment…" : mode === "signup" ? "Create account" : mode === "forgot" ? "Send reset link" : "Sign in"}
              </Button>
            </form>
            <div className="mt-3 flex items-center justify-between text-xs">
              <button
                type="button"
                className="cursor-pointer text-primary underline-offset-4 hover:underline"
                onClick={() => { setMode(mode === "forgot" ? "signin" : "forgot"); setError(null); setNotice(null); }}
              >
                {mode === "forgot" ? "Back to sign in" : "Forgot your password?"}
              </button>
              <Link to="/app/today" className="text-muted-foreground underline-offset-4 hover:underline">
                Explore sample data
              </Link>
            </div>
          </>
        )}
      </div>
      <p className="mt-4 max-w-sm text-center text-xs text-muted-foreground">
        By creating an account you agree to the{" "}
        <Link to="/terms" className="underline underline-offset-4">Terms</Link> and{" "}
        <Link to="/privacy" className="underline underline-offset-4">Privacy policy</Link>.
      </p>
    </div>
  );
}
