import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  CheckIcon,
  CpuIcon,
  DownloadIcon,
  GithubIcon,
  KeyRoundIcon,
  LaptopIcon,
  ServerIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  TerminalIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { APP_BASE_NAME, APP_VERSION } from "../../branding";
import {
  POLYMATH_DOCS_URL,
  POLYMATH_DOWNLOADS,
  POLYMATH_RELEASE_URL,
  POLYMATH_REPOSITORY_URL,
} from "../../lib/downloads";
import { Button } from "../ui/button";
import {
  readWorkspaceProfile,
  saveWorkspaceProfile,
  clearWorkspaceProfile,
  type WorkspaceProfile,
} from "./workspaceProfile";

function SectionLabel({ children }: { readonly children: React.ReactNode }) {
  return (
    <p className="text-2xs font-medium tracking-widest text-muted-foreground uppercase">
      {children}
    </p>
  );
}

function FeatureCard(props: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly body: string;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-card/40 p-5">
      <div className="mb-3 flex size-8 items-center justify-center rounded-lg border border-border/70 bg-background/70 text-foreground">
        {props.icon}
      </div>
      <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
      <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{props.body}</p>
    </div>
  );
}

function Step(props: { readonly index: string; readonly title: string; readonly body: string }) {
  return (
    <div className="flex gap-4">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background text-xs font-medium text-muted-foreground">
        {props.index}
      </span>
      <div>
        <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{props.body}</p>
      </div>
    </div>
  );
}

function DownloadCard(props: {
  readonly title: string;
  readonly meta: string;
  readonly body: string;
  readonly href?: string;
  readonly action: string;
  readonly primary?: boolean;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-border/70 bg-card/40 p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
        <span className="text-2xs text-muted-foreground">{props.meta}</span>
      </div>
      <p className="mt-2 flex-1 text-sm leading-6 text-muted-foreground">{props.body}</p>
      <Button
        className="mt-4 w-full"
        size="sm"
        variant={props.primary ? "default" : "outline"}
        render={
          props.href ? <a href={props.href} rel="noreferrer noopener" /> : <Link to="/pair" />
        }
      >
        {props.action}
      </Button>
    </div>
  );
}

export function LandingPage() {
  const gt = useGT();
  const [profile, setProfile] = useState<WorkspaceProfile | null>(() => readWorkspaceProfile());
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim().length === 0) return;
    setProfile(saveWorkspaceProfile({ name, email }));
    setSubmitted(true);
  };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2.5 px-4 sm:px-6">
          <img alt="" className="size-6 rounded-md" src="/icon-192x192.png" />
          <span className="text-sm font-semibold tracking-tight">{APP_BASE_NAME}</span>
          <nav className="ml-auto hidden items-center gap-5 text-xs text-muted-foreground md:flex">
            <a className="transition-colors hover:text-foreground" href="#features">
              {gt`Features`}
            </a>
            <a className="transition-colors hover:text-foreground" href="#downloads">
              {gt`Downloads`}
            </a>
            <a className="transition-colors hover:text-foreground" href={POLYMATH_DOCS_URL}>
              {gt`Docs`}
            </a>
            <a
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
              href={POLYMATH_REPOSITORY_URL}
            >
              <GithubIcon className="size-3.5" aria-hidden />
              {gt`GitHub`}
            </a>
          </nav>
          <Button
            className="ml-auto md:ml-3"
            size="sm"
            variant="outline"
            render={<Link to="/pair" />}
          >
            {gt`Pair this browser`}
          </Button>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-20">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border/70 bg-card/50 px-2.5 py-1 text-2xs text-muted-foreground">
              <span className="size-1.5 rounded-full bg-primary" aria-hidden />
              {gt`Self-hosted · MIT licensed · v${APP_VERSION}`}
            </div>
            <h1 className="max-w-xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              {gt`Your coding agents. Your machine. Your rules.`}
            </h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-muted-foreground">
              {gt`${APP_BASE_NAME} runs Claude, Codex, DeepSeek, and any ACP agent on your own computer, then gives you a fast desktop dashboard and a phone client to drive them from anywhere.`}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <Button
                size="lg"
                render={<a href={POLYMATH_DOWNLOADS.linuxX64} rel="noreferrer noopener" />}
              >
                <DownloadIcon className="size-4" aria-hidden />
                {gt`Download for Linux`}
              </Button>
              <Button size="lg" variant="outline" render={<a href="#signup" />}>
                {gt`Create your workspace`}
              </Button>
              <Button size="lg" variant="ghost" render={<Link to="/pair" />}>
                {gt`I already run it`}
                <ArrowRightIcon className="size-4" aria-hidden />
              </Button>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              {gt`Linux x64 executable. macOS and Windows build from source; Docker works everywhere.`}
            </p>
          </div>
          <div className="overflow-hidden rounded-xl border border-border/70 bg-card/40 shadow-2xl shadow-black/20">
            <img
              alt={gt`${APP_BASE_NAME} desktop dashboard and mobile client`}
              className="aspect-[4/3] w-full object-cover"
              src="/brand-hero.jpg"
            />
          </div>
        </section>

        <section className="border-y border-border/60 bg-card/20" id="features">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
            <SectionLabel>{gt`Why ${APP_BASE_NAME}`}</SectionLabel>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">
              {gt`Everything the hosted tools do, without giving up your machine.`}
            </h2>
            <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FeatureCard
                body={gt`Claude, Codex, DeepSeek Harness, and any ACP agent share one interface. Switch models mid-thread.`}
                icon={<CpuIcon className="size-4" aria-hidden />}
                title={gt`Bring your own agents`}
              />
              <FeatureCard
                body={gt`A desktop dashboard for your environment, and a phone client for threads, approvals, and terminals.`}
                icon={<SmartphoneIcon className="size-4" aria-hidden />}
                title={gt`Desktop and mobile`}
              />
              <FeatureCard
                body={gt`See every paired device, revoke sessions, and choose exactly which permissions a phone or a teammate gets.`}
                icon={<UsersIcon className="size-4" aria-hidden />}
                title={gt`You control access`}
              />
              <FeatureCard
                body={gt`Runs on your hardware. No vendor cloud, no resold tokens, no account between you and your agents.`}
                icon={<ShieldCheckIcon className="size-4" aria-hidden />}
                title={gt`Actually self-hosted`}
              />
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6" id="how">
          <SectionLabel>{gt`How it works`}</SectionLabel>
          <div className="mt-6 grid gap-8 lg:grid-cols-3">
            <Step
              body={gt`Download the Linux executable or clone the repo. The release bundles the web client, the agent harnesses, and a pinned runtime.`}
              index="1"
              title={gt`Install it`}
            />
            <Step
              body={gt`Run one command. Your environment comes up on localhost and prints a one-time link for this machine.`}
              index="2"
              title={gt`Start your environment`}
            />
            <Step
              body={gt`Open the dashboard, pair your phone with the permissions you choose, and start a thread.`}
              index="3"
              title={gt`Pair and build`}
            />
          </div>
          <div className="mt-8 rounded-xl border border-border/70 bg-card/40">
            <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5 text-2xs text-muted-foreground">
              <TerminalIcon className="size-3.5" aria-hidden />
              {gt`Linux x64`}
            </div>
            <pre className="overflow-x-auto p-4 text-xs leading-6 text-foreground">
              <code>{`tar -xzf polycode-0.1.15-linux-x64.tar.gz\ncd polycode-0.1.15-linux-x64\n./polycode serve --host 127.0.0.1 --port 3773\n./polycode auth pairing create --base-url http://localhost:3773`}</code>
            </pre>
          </div>
        </section>

        <section className="border-y border-border/60 bg-card/20" id="downloads">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
            <SectionLabel>{gt`Downloads`}</SectionLabel>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">
              {gt`Install once. Pair the devices you choose.`}
            </h2>
            <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DownloadCard
                action={gt`Download Linux x64`}
                body={gt`Self-contained executable with the web client and agent CLIs. No Node, Docker, or build tools needed.`}
                href={POLYMATH_DOWNLOADS.linuxX64}
                meta={gt`Verified`}
                primary
                title={gt`Linux`}
              />
              <DownloadCard
                action={gt`Build on macOS`}
                body={gt`Apple Silicon and Intel: build the same bundle on your Mac with one command. A signed download is not published yet.`}
                href={POLYMATH_DOCS_URL}
                meta={gt`Source`}
                title={gt`macOS`}
              />
              <DownloadCard
                action={gt`Build on Windows`}
                body={gt`Use Docker Desktop or build from source in WSL 2. A native installer is not published yet.`}
                href={POLYMATH_DOCS_URL}
                meta={gt`Source`}
                title={gt`Windows`}
              />
              <DownloadCard
                action={gt`Read the guide`}
                body={gt`The full self-hosting guide covers Docker, TLS, backups, upgrades, and connecting your own agents.`}
                href={POLYMATH_DOCS_URL}
                meta={gt`Docs`}
                title={gt`Docker & guides`}
              />
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              {gt`Every release: `}
              <a className="underline underline-offset-2" href={POLYMATH_RELEASE_URL}>
                {gt`release notes and assets`}
              </a>
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6" id="signup">
          <div className="grid gap-8 rounded-2xl border border-border/70 bg-card/40 p-6 sm:p-8 lg:grid-cols-[1fr_0.9fr] lg:items-center">
            <div>
              <SectionLabel>{gt`Get started`}</SectionLabel>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                {profile ? gt`Welcome, ${profile.name}.` : gt`Create your workspace profile.`}
              </h2>
              <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
                {gt`This profile stays in this browser and on the machine where you install ${APP_BASE_NAME}. There is no hosted account and no password: your environment, agents, and credentials never leave your computer.`}
              </p>
              <ul className="mt-5 space-y-2 text-sm text-muted-foreground">
                {[
                  gt`Download the executable or run it from source`,
                  gt`Start it on your machine and pair this browser`,
                  gt`Pair your phone with the permissions you choose`,
                ].map((item) => (
                  <li className="flex items-center gap-2" key={item}>
                    <CheckIcon className="size-3.5 text-primary" aria-hidden />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-border/70 bg-background/60 p-5">
              {profile ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
                      {profile.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{profile.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {profile.email || gt`No email saved`}
                      </p>
                    </div>
                  </div>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {submitted
                      ? gt`Your profile is saved. Install ${APP_BASE_NAME}, then pair this browser.`
                      : gt`Your profile is saved in this browser. Continue on this machine, or pair an environment you already run.`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      render={<a href={POLYMATH_DOWNLOADS.linuxX64} rel="noreferrer noopener" />}
                    >
                      <DownloadIcon className="size-3.5" aria-hidden />
                      {gt`Download for Linux`}
                    </Button>
                    <Button size="sm" variant="outline" render={<Link to="/pair" />}>
                      {gt`Pair this browser`}
                    </Button>
                  </div>
                  <button
                    className="text-xs text-muted-foreground underline underline-offset-2"
                    onClick={() => {
                      clearWorkspaceProfile();
                      setProfile(null);
                      setSubmitted(false);
                    }}
                    type="button"
                  >
                    {gt`Start over with another profile`}
                  </button>
                </div>
              ) : (
                <form className="space-y-3" onSubmit={submit}>
                  <div>
                    <label className="text-xs font-medium text-foreground" htmlFor="signup-name">
                      {gt`Your name`}
                    </label>
                    <input
                      autoComplete="name"
                      className="mt-1 flex h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                      id="signup-name"
                      onChange={(event) => setName(event.currentTarget.value)}
                      placeholder={gt`Ada Lovelace`}
                      required
                      value={name}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground" htmlFor="signup-email">
                      {gt`Email (optional)`}
                    </label>
                    <input
                      autoComplete="email"
                      className="mt-1 flex h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                      id="signup-email"
                      onChange={(event) => setEmail(event.currentTarget.value)}
                      placeholder="you@example.com"
                      type="email"
                      value={email}
                    />
                  </div>
                  <Button
                    className="w-full"
                    disabled={name.trim().length === 0}
                    size="sm"
                    type="submit"
                  >
                    <KeyRoundIcon className="size-3.5" aria-hidden />
                    {gt`Create workspace profile`}
                  </Button>
                  <p className="text-2xs leading-5 text-muted-foreground">
                    {gt`No server account is created. This only personalizes your local setup.`}
                  </p>
                </form>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border/60">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            {gt`${APP_BASE_NAME} is an independent, MIT-licensed fork of T3 Code. T3 Code and its marks belong to T3 Tools, Inc. This project is not affiliated with or endorsed by T3 Tools.`}
          </p>
          <div className="flex items-center gap-4">
            <a className="hover:text-foreground" href={POLYMATH_REPOSITORY_URL}>
              {gt`Source`}
            </a>
            <a className="hover:text-foreground" href={POLYMATH_DOCS_URL}>
              {gt`Docs`}
            </a>
            <span className="inline-flex items-center gap-1">
              <LaptopIcon className="size-3" aria-hidden />
              {gt`Self-hosted`}
            </span>
            <span className="inline-flex items-center gap-1">
              <ServerIcon className="size-3" aria-hidden />
              {APP_VERSION}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
