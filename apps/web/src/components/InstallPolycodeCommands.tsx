import { T } from "gt-react";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/**
 * Setup steps for another computer: get Polycode, then run `command`. Both shell families are
 * shown because the browser showing this is often not the computer being set up.
 */
export function InstallPolycodeCommands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-xs text-muted-foreground">
        <T>macOS, Linux (Docker)</T>
      </p>
      <CommandBlock command="git clone https://github.com/ihabshea/polycode.git && cd t3code && ./deploy/quickstart.sh" />
      <p className="text-xs text-muted-foreground">
        <T>Windows (PowerShell, Docker Desktop)</T>
      </p>
      <CommandBlock command="git clone https://github.com/ihabshea/polycode.git; cd t3code; docker compose up -d --build" />
      <p className="text-xs text-muted-foreground">
        <T>Then</T>
      </p>
      <CommandBlock command={command} />
      <p className="text-xs text-muted-foreground">
        <T>Run the printed pairing link after the stack starts.</T>
      </p>
    </div>
  );
}
