import { Mic } from "lucide-react";
import { toast } from "sonner";
import { Soon } from "@/components/bits";

/** Large microphone button. Voice input is a placeholder in this build. */
export function MicButton() {
  return (
    <div className="flex items-center gap-4 rounded-lg border border-dashed px-4 py-3">
      <button
        type="button"
        aria-label="Dictate an invoice (placeholder)"
        className="flex size-16 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        onClick={() => toast.info("Voice invoicing is a placeholder", { description: "Speaking an invoice will be added later." })}
      >
        <Mic className="size-7" aria-hidden="true" />
      </button>
      <div className="min-w-0">
        <p className="font-medium">
          Say it, send it <Soon>Voice: placeholder</Soon>
        </p>
        <p className="text-muted-foreground">"Invoice Kestrel for 12 hours of design at my usual rate, due in 14 days."</p>
      </div>
    </div>
  );
}
