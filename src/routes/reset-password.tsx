import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSession } from "@/hooks/use-session";
import { getSupabase } from "@/lib/supabase";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Choose a new password · ClientRank" },
      { name: "description", content: "Set a new password for your ClientRank account." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = Route.useNavigate();
  const session = useSession();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8 || password.length > 72) return setError("Use between 8 and 72 characters");
    const supabase = getSupabase();
    if (!supabase) return;
    setBusy(true);
    const res = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    void navigate({ to: "/app/today", replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link to="/" className="mb-6">
        <Logo className="text-base" />
      </Link>
      <div className="w-full max-w-sm rounded-lg border bg-card p-5">
        <h1 className="mb-4 text-lg font-semibold">Choose a new password</h1>
        {session === undefined ? (
          <p className="text-muted-foreground" aria-busy="true">Checking your reset link…</p>
        ) : session === null ? (
          <div className="space-y-3">
            <p role="alert" className="text-muted-foreground">This reset link is invalid or has expired. Request a new one from the sign-in page.</p>
            <Button asChild variant="outline">
              <Link to="/auth">Back to sign in</Link>
            </Button>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={(e) => void submit(e)} noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New password</Label>
              <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} required />
            </div>
            {error ? <p role="alert" className="text-destructive">{error}</p> : null}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Saving…" : "Save new password"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
