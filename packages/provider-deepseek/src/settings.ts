// Shared with the client settings form; keep schema code browser-safe.
import {
  CustomModelSetting,
  ProviderDriverKind,
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
  secretSetting,
  SettingsSecretValue,
  TrimmedString,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The driver kind DeepSeek threads, settings, and usage records are stored under. */
export const DEEPSEEK_DRIVER_KIND = ProviderDriverKind.make("deepseek");

/** The Messages API root DeepSeek documents for Anthropic-compatible clients. */
export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com/anthropic";

/**
 * An optional HTTP(S) endpoint with no credentials, query, or fragment, so a
 * pasted URL can never smuggle a secret into a log line. An empty value means
 * "the harness default".
 */
const OptionalEndpoint = Schema.String.pipe(
  Schema.check(
    Schema.isMaxLength(2048),
    Schema.makeFilter((value: string) => {
      if (value.length === 0) return true;
      try {
        const url = new URL(value);
        return (
          (url.protocol === "http:" || url.protocol === "https:") &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    }),
  ),
  Schema.withDecodingDefault(Effect.succeed("")),
);

export const DeepSeekSettings = makeProviderSettingsSchema(
  {
    // Opt-in like the other harness-backed providers: DeepSeek needs an
    // externally installed `dsh` and an API key, so it appears in Add provider
    // (featured) and stays out of every environment until someone enables it.
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("dsh").pipe(
      Schema.annotateKey({
        title: "Harness binary path",
        description:
          "The DeepSeek Harness command Polycode runs as an Agent Client Protocol agent (default `dsh`).",
        providerSettingsForm: { placeholder: "dsh", clearWhenEmpty: "omit" },
      }),
    ),
    apiKey: SettingsSecretValue.pipe(
      secretSetting,
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "DeepSeek API key",
        description:
          "Stored on this environment and sent only to the harness process. Leave blank to inherit DEEPSEEK_API_KEY from the instance environment.",
        providerSettingsForm: {
          control: "password",
          placeholder: "sk-…",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    baseUrl: OptionalEndpoint.pipe(
      Schema.annotateKey({
        title: "API endpoint",
        description:
          "Messages API root for a gateway or self-hosted DeepSeek-compatible endpoint. Blank uses the official https://api.deepseek.com/anthropic endpoint (or DEEPSEEK_BASE_URL from the instance environment).",
        providerSettingsForm: {
          placeholder: DEFAULT_DEEPSEEK_BASE_URL,
          clearWhenEmpty: "omit",
        },
      }),
    ),
    model: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Default model",
        description:
          "Model a new thread starts on. Blank uses the harness default; models the provider advertises (and custom IDs below) stay selectable per thread.",
        providerSettingsForm: { placeholder: "Harness default", clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    dshHome: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Harness home path",
        description:
          "Optional DSH_HOME override. Blank keeps harness state, credentials, and sessions under this environment's Polycode state directory.",
        providerSettingsForm: { placeholder: "Managed by Polycode", clearWhenEmpty: "omit" },
      }),
    ),
  },
  { order: ["binaryPath", "apiKey", "baseUrl", "model", "dshHome"] },
);
export type DeepSeekSettings = typeof DeepSeekSettings.Type;

export const DEFAULT_DEEPSEEK_SETTINGS: DeepSeekSettings = Schema.decodeSync(DeepSeekSettings)({});
