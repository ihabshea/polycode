import { ProviderDriverKind } from "@t3tools/contracts";
import { defineProviderClient } from "@t3tools/provider-core/client";

import { DeepSeekSettings } from "./settings.ts";

/**
 * The provider's mark: a prism cut from DeepSeek's brand blue, simplified for a
 * 24-unit box so it stays legible at 16 px and beside the composer's text.
 */
const PRISM_OUTER = "M12 1.4 22.6 12 12 22.6 1.4 12ZM12 6 6 12l6 6 6-6Z";
const PRISM_ACCENT = "M15.6 8.4 19.2 12l-3.6 3.6L12 12Z";

export const deepSeekClient = defineProviderClient({
  driverKind: ProviderDriverKind.make("deepseek"),
  label: "DeepSeek",
  featured: true,
  modelFamilies: ["DeepSeek"],
  settingsSchema: DeepSeekSettings,
  icon: {
    viewBox: "0 0 24 24",
    fill: {
      light: "#4D6BFE",
      dark: "#7C93FF",
    },
    paths: [
      // The diamond's core is a hole (evenodd), so the mark reads at small sizes.
      { d: PRISM_OUTER, fillRule: "evenodd" },
      { d: PRISM_ACCENT, fill: { light: "#0A1330", dark: "#0B1020" } },
    ],
  },
});
