import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
  }, []);
  const apply = (t: Theme) => {
    document.documentElement.classList.toggle("dark", t === "dark");
    localStorage.setItem("clientrank.theme", t);
    setTheme(t);
  };
  return [theme, apply];
}
