/** The browser-local profile a visitor creates before installing or pairing. */
export interface WorkspaceProfile {
  readonly name: string;
  readonly email: string;
  readonly createdAt: string;
}

const STORAGE_KEY = "polymath.workspace-profile.v1";

export function readWorkspaceProfile(): WorkspaceProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceProfile>;
    if (typeof parsed.name !== "string" || parsed.name.trim().length === 0) return null;
    return {
      name: parsed.name,
      email: typeof parsed.email === "string" ? parsed.email : "",
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveWorkspaceProfile(input: { readonly name: string; readonly email: string }) {
  const profile: WorkspaceProfile = {
    name: input.name.trim(),
    email: input.email.trim(),
    createdAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // A browser with storage disabled still gets the download links.
  }
  return profile;
}

export function clearWorkspaceProfile() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
