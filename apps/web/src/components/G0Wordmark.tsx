import wordmarkUrl from "../../../../assets/prod/wordmark.svg";
import { APP_BASE_NAME } from "../branding";
import { cn } from "../lib/utils";

export function G0Wordmark({ className }: { readonly className?: string }) {
  return (
    <span
      role="img"
      aria-label={APP_BASE_NAME}
      className={cn(
        "inline-block aspect-[6/1] shrink-0 bg-current mask-contain mask-center mask-no-repeat",
        className,
      )}
      style={{ maskImage: `url("${wordmarkUrl}")` }}
    />
  );
}
