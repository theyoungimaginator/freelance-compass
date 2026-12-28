import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";

/** Text or number input that saves when you leave the field or press Enter. */
export function CommitInput({
  value,
  onCommit,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: string | number;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    if (draft !== String(value)) onCommit(draft);
  };
  return (
    <Input
      {...props}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/** Parses a non-negative number; falls back when the text is not one. */
export function toNumber(text: string, fallback = 0, max = 1_000_000): number {
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
}
