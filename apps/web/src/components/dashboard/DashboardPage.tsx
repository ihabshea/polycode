import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthClientSession,
  type AuthPairingLink,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  DownloadIcon,
  LaptopIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
} from "lucide-react";
import { useState } from "react";

import { APP_VERSION } from "../../branding";
import { POLYMATH_DOCS_URL, POLYMATH_DOWNLOADS } from "../../lib/downloads";
import { Button } from "../ui/button";
import { SessionPermissions } from "../settings/SessionPermissions";
import {
  AuthorizedClientsHeaderAction,
  PairingClientsList,
} from "../settings/AuthorizedClientsSettings";
import {
  sortDesktopClientSessions,
  sortDesktopPairingLinks,
  toDesktopClientSessionRecord,
  toDesktopPairingLinkRecord,
} from "../settings/ConnectionsSettings.logic";
import { useAccessEnvironment } from "../settings/useAccessEnvironment";
import { authEnvironment } from "../../state/auth";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope, useEnvironmentSessionState } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { readWorkspaceProfile } from "../landing/workspaceProfile";
import type { ServerClientSessionRecord } from "~/environments/primary";

export function DashboardPage() {
  const gt = useGT();
  const m = useMessages();
  const [profile] = useState(() => readWorkspaceProfile());
  const { environment } = useAccessEnvironment(null);
  const environmentId = environment?.environmentId ?? null;
  const canReadAccess = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const canWriteAccess = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const sessionState = useEnvironmentSessionState(environmentId);
  const connected = environment?.connection.phase === "connected";

  const accessChanges = useEnvironmentQuery(
    canReadAccess && environmentId !== null
      ? authEnvironment.accessChanges({ environmentId, input: null })
      : null,
    m,
  );
  const snapshot = accessChanges.data?.type === "snapshot" ? accessChanges.data.payload : null;
  const pairingLinks = sortDesktopPairingLinks(
    (snapshot?.pairingLinks ?? []).map((link: AuthPairingLink) => toDesktopPairingLinkRecord(link)),
  );
  const clientSessions = sortDesktopClientSessions(
    (snapshot?.clientSessions ?? []).map((session: AuthClientSession) =>
      toDesktopClientSessionRecord(session),
    ),
  );

  const [createdPairingCredentials, setCreatedPairingCredentials] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const [newestPairingLinkId, setNewestPairingLinkId] = useState<string | null>(null);
  const [revokingPairingLinkId, setRevokingPairingLinkId] = useState<string | null>(null);
  const [revokingClientSessionId, setRevokingClientSessionId] = useState<string | null>(null);
  const revokePairingLink = useAtomCommand(authEnvironment.revokePairingLink, {
    reportFailure: false,
  });
  const revokeClient = useAtomCommand(authEnvironment.revokeClient, { reportFailure: false });

  const handlePairingLinkCreated = (created: { id: string; credential: string }) => {
    setCreatedPairingCredentials((current) => new Map(current).set(created.id, created.credential));
    setNewestPairingLinkId(created.id);
  };

  const handleRevokePairingLink = async (id: string) => {
    if (environmentId === null) return;
    setRevokingPairingLinkId(id);
    await revokePairingLink({ environmentId, input: { id } });
    setRevokingPairingLinkId(null);
  };

  const handleRevokeClientSession = async (sessionId: ServerClientSessionRecord["sessionId"]) => {
    if (environmentId === null) return;
    setRevokingClientSessionId(sessionId);
    await revokeClient({ environmentId, input: { sessionId } });
    setRevokingClientSessionId(null);
  };

  const currentScopes = sessionState.data?.authenticated
    ? (sessionState.data.permissions ?? sessionState.data.scopes ?? [])
    : [];

  return (
    <div className="scrollbar-gutter-both h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-2xs font-medium tracking-widest text-muted-foreground uppercase">
              {gt`Desktop dashboard`}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">
              {profile ? gt`Welcome back, ${profile.name}` : gt`Your workspace`}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {environment?.label ?? gt`This environment`}
              <span className="mx-1.5 text-border">/</span>
              <span className={connected ? "text-foreground" : "text-muted-foreground"}>
                {connected ? gt`Connected` : gt`Connecting`}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" render={<Link to="/welcome" />}>
              <SmartphoneIcon className="size-3.5" aria-hidden />
              {gt`Set up providers`}
            </Button>
            <Button size="sm" render={<Link to="/settings/access" />}>
              <ShieldCheckIcon className="size-3.5" aria-hidden />
              {gt`Full access settings`}
            </Button>
          </div>
        </header>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-border/70 bg-card/40 p-4">
            <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
              {gt`This environment`}
            </p>
            <p className="mt-2 text-sm font-medium">{environment?.label ?? gt`Loading`}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {typeof window === "undefined" ? "" : window.location.origin}
            </p>
            <p className="mt-3 text-2xs text-muted-foreground">{gt`Server v${APP_VERSION}`}</p>
          </div>
          <div className="rounded-xl border border-border/70 bg-card/40 p-4">
            <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
              {gt`Run it yourself`}
            </p>
            <p className="mt-2 text-sm font-medium">{gt`Linux x64 executable`}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {gt`No Docker needed. Extract, run `}
              <code className="rounded bg-background px-1">./t3 serve</code>
              {gt`, then pair this browser.`}
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                size="xs"
                render={<a href={POLYMATH_DOWNLOADS.linuxX64} rel="noreferrer noopener" />}
              >
                <DownloadIcon className="size-3" aria-hidden />
                {gt`Download`}
              </Button>
              <Button size="xs" variant="outline" render={<a href={POLYMATH_DOCS_URL} />}>
                {gt`Guide`}
                <ArrowUpRightIcon className="size-3" aria-hidden />
              </Button>
            </div>
          </div>
          <div className="rounded-xl border border-border/70 bg-card/40 p-4">
            <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
              {gt`This browser`}
            </p>
            <p className="mt-2 text-sm font-medium">
              {currentScopes.length > 0
                ? gt`${currentScopes.length} permissions granted`
                : gt`Session not reported`}
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {gt`The phone or laptop you pair below gets only the permissions you select for it.`}
            </p>
            <div className="mt-3">
              <LaptopIcon className="size-4 text-muted-foreground" aria-hidden />
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border/70 bg-card/40">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
            <div>
              <h2 className="text-sm font-medium">{gt`Devices and access`}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {gt`Revoke a session, or create a pairing link with exactly the permissions a device needs.`}
              </p>
            </div>
            {environmentId !== null && canWriteAccess ? (
              <AuthorizedClientsHeaderAction
                clientSessions={canReadAccess ? clientSessions : null}
                delegatableScopes={currentScopes}
                environmentId={environmentId}
                isRevokingOtherClients={false}
                onPairingLinkCreated={handlePairingLinkCreated}
                onRevokeOtherClients={async () => {
                  for (const session of clientSessions) {
                    if (!session.current) await handleRevokeClientSession(session.sessionId);
                  }
                }}
              />
            ) : null}
          </div>
          <div className="divide-y divide-border/50">
            {canReadAccess ? (
              <PairingClientsList
                canRevoke={canWriteAccess}
                clientSessions={clientSessions}
                createdPairingCredentials={createdPairingCredentials}
                defaultEndpointKey={null}
                endpointUrl={typeof window === "undefined" ? null : window.location.origin}
                endpoints={[]}
                isLoading={accessChanges.isPending}
                onRevokeClientSession={(sessionId) => void handleRevokeClientSession(sessionId)}
                onRevokePairingLink={(id) => void handleRevokePairingLink(id)}
                pairingLinks={pairingLinks}
                revokingClientSessionId={revokingClientSessionId}
                revokingPairingLinkId={revokingPairingLinkId}
                servedByEnvironment={false}
                sharedPairingLinkId={newestPairingLinkId}
              />
            ) : (
              <p className="px-4 py-4 text-xs text-muted-foreground">
                {gt`This session cannot read access management for this environment.`}
              </p>
            )}
          </div>
          <div className="border-t border-border/60 px-4 py-2.5 text-right">
            <Link className="text-xs underline underline-offset-2" to="/settings/access">
              {gt`Open full access settings`}
            </Link>
          </div>
        </section>

        <section className="rounded-xl border border-border/70 bg-card/40 p-4">
          <h2 className="text-sm font-medium">
            <T>This browser's permissions</T>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {gt`Use Full access settings to create narrower links for a phone or a teammate.`}
          </p>
          {environmentId !== null ? (
            <SessionPermissions connected={connected} environmentId={environmentId} />
          ) : null}
        </section>
      </div>
    </div>
  );
}
