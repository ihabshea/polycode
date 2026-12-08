/** Release artifacts the landing page and dashboard link to. */
export const POLYMATH_VERSION = "0.1.15";
export const POLYMATH_REPOSITORY_URL = "https://github.com/ihabshea/polycode";
export const POLYMATH_RELEASES_URL = `${POLYMATH_REPOSITORY_URL}/releases`;
export const POLYMATH_RELEASE_URL = `${POLYMATH_REPOSITORY_URL}/releases/tag/v${POLYMATH_VERSION}`;
export const POLYMATH_DOCS_URL = `${POLYMATH_REPOSITORY_URL}/blob/main/docs/run-your-own.md`;

const releaseAsset = (name: string) =>
  `${POLYMATH_REPOSITORY_URL}/releases/download/v${POLYMATH_VERSION}/${name}`;

export const POLYMATH_DOWNLOADS = {
  linuxX64: releaseAsset(`polycode-${POLYMATH_VERSION}-linux-x64.tar.gz`),
  windowsX64: releaseAsset(`polycode-${POLYMATH_VERSION}-win-x64.zip`),
} as const;
