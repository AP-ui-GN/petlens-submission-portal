import * as React from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "flex h-10 w-full border border-line bg-white px-3 text-sm text-foreground outline-none placeholder:text-muted",
        className,
      )}
      {...props}
    />
  );
}
