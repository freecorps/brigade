import { m } from "@freecorps/brigade-i18n";
import { SmartphoneIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { connectUrl } from "@/lib/app-sign-in";

/** Only the dashboard origin crosses into the app. The address stays selectable if the app is missing. */
export function OpenInApp() {
  const origin = window.location.origin;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <p className="select-all font-mono text-sm [overflow-wrap:anywhere]">{origin}</p>
      <a
        href={connectUrl(origin)}
        className={buttonVariants({
          variant: "outline",
          className: "h-auto min-h-11 max-w-full whitespace-normal pointer-fine:h-auto",
        })}
      >
        <SmartphoneIcon aria-hidden />
        {m.use_app({ part: "open" })}
      </a>
      <p className="text-sm text-muted-foreground">{m.use_app({ part: "confirm" })}</p>
    </div>
  );
}
