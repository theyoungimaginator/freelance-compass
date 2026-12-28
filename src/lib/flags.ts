import { useEffect, useState } from "react";

// Feature flags. "tools" hides the placeholder Tools section until it is ready.
// Turn it on for everyone with VITE_FLAG_TOOLS=true, or per browser in Settings.
const KEY = "clientrank.flag.tools";
const envOn = (import.meta.env["VITE_FLAG_TOOLS"] as string | undefined) === "true";

export function setToolsFlag(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  window.dispatchEvent(new Event("clientrank-flags"));
}

export function useToolsFlag(): boolean {
  const [on, setOn] = useState(envOn);
  useEffect(() => {
    const read = () => setOn(envOn || localStorage.getItem(KEY) === "1");
    read();
    window.addEventListener("clientrank-flags", read);
    return () => window.removeEventListener("clientrank-flags", read);
  }, []);
  return on;
}
