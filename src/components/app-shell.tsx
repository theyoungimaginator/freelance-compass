import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarRange,
  ClipboardCheck,
  FileText,
  FolderKanban,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  SunMedium,
  Users,
  Wallet,
  Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useSession } from "@/hooks/use-session";
import { useTheme } from "@/hooks/use-theme";
import { useToolsFlag } from "@/lib/flags";
import { getSupabase } from "@/lib/supabase";

const NAV = [
  { to: "/app/today", label: "Today", icon: SunMedium },
  { to: "/app/clients", label: "Clients", icon: Users },
  { to: "/app/projects", label: "Projects", icon: FolderKanban },
  { to: "/app/invoices", label: "Invoices", icon: FileText },
  { to: "/app/forecast", label: "Forecast", icon: CalendarRange },
  { to: "/app/salary", label: "Salary", icon: Wallet },
  { to: "/app/review", label: "Review", icon: ClipboardCheck },
  { to: "/app/tools", label: "Tools", icon: Wrench },
  { to: "/app/settings", label: "Settings", icon: Settings },
] as const;

const linkBase = "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground";
const linkActive = "bg-accent text-accent-foreground font-medium";

export function AppShell({ children }: { children: ReactNode }) {
  const tools = useToolsFlag();
  const session = useSession();
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const items = NAV.filter((n) => n.to !== "/app/tools" || tools);
  const primary = items.slice(0, 4);

  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await getSupabase()?.auth.signOut();
    void navigate({ to: "/", replace: true });
  };

  const account = (
    <div className="space-y-1 border-t p-2">
      <button type="button" className={`${linkBase} w-full`} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
        {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
        {theme === "dark" ? "Light mode" : "Dark mode"}
      </button>
      {session ? (
        <button type="button" className={`${linkBase} w-full`} onClick={() => void signOut()}>
          <LogOut className="size-4" /> Sign out
        </button>
      ) : null}
      {session ? <p className="truncate px-2.5 pt-1 text-xs text-muted-foreground">{session.user.email}</p> : null}
    </div>
  );

  return (
    <div className="min-h-screen overflow-x-clip md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen flex-col border-r bg-sidebar md:flex">
        <Link to="/app/today" className="px-4 py-4">
          <Logo />
        </Link>
        <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto px-2">
          {items.map((n) => (
            <Link key={n.to} to={n.to} className={linkBase} activeProps={{ className: linkActive }}>
              <n.icon className="size-4 shrink-0" aria-hidden="true" />
              {n.label}
            </Link>
          ))}
        </nav>
        {account}
      </aside>

      <div className="min-w-0 pb-16 md:pb-0">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b bg-background px-4 md:hidden">
          <Link to="/app/today">
            <Logo />
          </Link>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Open menu">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-64 flex-col gap-0 p-0">
              <SheetHeader className="border-b px-4 py-3 text-left">
                <SheetTitle className="text-sm">Menu</SheetTitle>
              </SheetHeader>
              <nav aria-label="All sections" className="flex-1 space-y-0.5 overflow-y-auto p-2">
                {items.map((n) => (
                  <Link key={n.to} to={n.to} className={linkBase} activeProps={{ className: linkActive }} onClick={() => setOpen(false)}>
                    <n.icon className="size-4 shrink-0" aria-hidden="true" />
                    {n.label}
                  </Link>
                ))}
              </nav>
              {account}
            </SheetContent>
          </Sheet>
        </header>

        {session === null ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b bg-secondary px-4 py-1.5 text-xs sm:px-6">
            <span className="text-muted-foreground">
              You are exploring <strong className="font-medium text-foreground">sample data</strong>. Changes reset when you reload.
            </span>
            <Link to="/auth" className="font-medium text-primary underline-offset-4 hover:underline">
              Sign in to use your own workspace
            </Link>
          </div>
        ) : null}

        <main>{children}</main>

        <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-background md:hidden">
          {primary.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="flex min-w-0 flex-col items-center gap-0.5 px-1 py-2 text-center text-[0.6875rem] text-muted-foreground"
              activeProps={{ className: "text-primary font-medium" }}
            >
              <n.icon className="size-5 shrink-0" aria-hidden="true" />
              <span className="max-w-full truncate">{n.label}</span>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
