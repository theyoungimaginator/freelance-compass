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
import { toast } from "sonner";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useSession } from "@/hooks/use-session";
import { useTheme } from "@/hooks/use-theme";
import { useToolsFlag } from "@/lib/flags";
import { getSupabase } from "@/lib/supabase";

const CORE_NAV = [
  { to: "/app/today", label: "Today", icon: SunMedium },
  { to: "/app/clients", label: "Clients", icon: Users },
  { to: "/app/projects", label: "Projects", icon: FolderKanban },
  { to: "/app/invoices", label: "Invoices", icon: FileText },
] as const;

const RHYTHM_NAV = [
  { to: "/app/forecast", label: "Forecast", icon: CalendarRange },
  { to: "/app/salary", label: "Salary", icon: Wallet },
  { to: "/app/review", label: "Review", icon: ClipboardCheck },
] as const;

const UTILITY_NAV = [
  { to: "/app/tools", label: "Tools", icon: Wrench },
  { to: "/app/settings", label: "Settings", icon: Settings },
] as const;

const linkBase =
  "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar";
const linkActive =
  "bg-accent font-medium text-accent-foreground [&_svg]:stroke-[2.2]";

export function AppShell({ children }: { children: ReactNode }) {
  const tools = useToolsFlag();
  const session = useSession();
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const utilityItems = UTILITY_NAV.filter((n) => n.to !== "/app/tools" || tools);
  const navGroups = [
    { label: "Core", items: CORE_NAV },
    { label: "Cash & rhythm", items: RHYTHM_NAV },
    { label: "Utility", items: utilityItems },
  ] as const;

  const signOut = async () => {
    try {
      await qc.cancelQueries();
      const sb = getSupabase();
      if (sb) {
        const { error } = await sb.auth.signOut();
        if (error) throw error;
      }
      qc.clear();
      void navigate({ to: "/", replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't sign out. Please try again.");
    }
  };

  const nextTheme = theme === "dark" ? "light" : "dark";

  const renderGroups = (onNavigate?: () => void) => (
    <div className="space-y-3">
      {navGroups.map((group, idx) => (
        <div
          key={group.label}
          role="group"
          aria-label={group.label}
          className={idx > 0 ? "space-y-0.5 border-t pt-3" : "space-y-0.5"}
        >
          {group.items.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className={linkBase}
              activeProps={{ className: linkActive, "aria-current": "page" }}
              onClick={onNavigate}
            >
              <n.icon className="size-4 shrink-0" aria-hidden="true" />
              {n.label}
            </Link>
          ))}
        </div>
      ))}
    </div>
  );

  const account = (
    <div className="space-y-1 border-t p-2">
      <button
        type="button"
        className={`${linkBase} w-full`}
        aria-label={`Switch to ${nextTheme} mode`}
        onClick={() => setTheme(nextTheme)}
      >
        {theme === "dark" ? (
          <Sun className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <Moon className="size-4 shrink-0" aria-hidden="true" />
        )}
        {theme === "dark" ? "Light mode" : "Dark mode"}
      </button>
      {session ? (
        <button type="button" className={`${linkBase} w-full`} onClick={() => void signOut()}>
          <LogOut className="size-4 shrink-0" aria-hidden="true" />
          Sign out
        </button>
      ) : null}
      {session ? (
        <p className="truncate px-2.5 pt-1 text-xs text-muted-foreground">{session.user.email}</p>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-[100dvh] overflow-x-clip md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
      >
        Skip to main content
      </a>

      <aside className="sticky top-0 hidden h-[100dvh] flex-col border-r bg-sidebar md:flex">
        <Link
          to="/app/today"
          className="rounded-md px-4 py-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Logo />
        </Link>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-2">
          {renderGroups()}
        </nav>
        {account}
      </aside>

      <div className="min-w-0 pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b bg-background px-4 md:hidden">
          <Link
            to="/app/today"
            className="rounded-md py-1 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Logo />
          </Link>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="min-h-10 min-w-10" aria-label="Open menu">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-64 flex-col gap-0 p-0">
              <SheetHeader className="flex h-12 justify-center border-b px-4 pr-12 text-left">
                <SheetTitle className="text-sm font-medium">Menu</SheetTitle>
              </SheetHeader>
              <nav aria-label="All sections" className="flex-1 overflow-y-auto p-2">
                {renderGroups(() => setOpen(false))}
              </nav>
              {account}
            </SheetContent>
          </Sheet>
        </header>

        <main id="main-content" tabIndex={-1} className="focus:outline-hidden">
          {children}
        </main>

        <nav
          aria-label="Quick"
          className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          {CORE_NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-center text-[0.6875rem] leading-tight text-muted-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              activeProps={{
                className: "text-primary font-medium [&_svg]:stroke-[2.2]",
                "aria-current": "page",
              }}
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
