"use client";

import { AnimatePresence, motion, useAnimate } from "motion/react";
import Image, { type StaticImageData } from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

import ghost1Img from "@/assets/ghost1.webp";
import candleImg from "@/assets/perks/candle.webp";
import ravenImg from "@/assets/perks/raven.webp";
import { GithubMark } from "@/components/github-mark";
import { RevenantLogo } from "@/components/revenant-logo";
import { useScene } from "@/components/scene";
import { useSoul } from "@/lib/api/use-soul";
import { AVATARS } from "@/lib/avatars";
import { cn } from "@/lib/cn";
import { NOTICE_ICON as KIND_ICON, timeAgo, useNotifications, type Notification } from "@/lib/notifications";
import { playBellToll, playWhoosh } from "@/lib/sound";
import { useStartSignIn } from "@/lib/start-sign-in";

const EASE = [0.22, 1, 0.36, 1] as const;

/** Top-bar entrance, in seconds from when the underworld first appears. */
export const TOPBAR_T = { rule: 0.6, search: 0.95, pill: 1.25 };

function BellIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12 2.5a1.5 1.5 0 0 1 1.5 1.5v.6A6.5 6.5 0 0 1 18.5 11v3.6l1.6 2.4a1 1 0 0 1-.83 1.55H4.73a1 1 0 0 1-.83-1.55l1.6-2.4V11a6.5 6.5 0 0 1 5-6.4V4A1.5 1.5 0 0 1 12 2.5Z" />
      <path d="M9.5 19.5h5a2.5 2.5 0 0 1-5 0Z" />
    </svg>
  );
}

const NOTICE_ICON: Record<"banshee" | "candle" | "raven", StaticImageData> = { banshee: ghost1Img, candle: candleImg, raven: ravenImg };

/** The notification list: unrolls like a scroll beneath the bell. */
function Notifications({ items, onClose, onSeen }: { items: Notification[]; onClose: () => void; onSeen: () => void }) {
  const { openGrave } = useScene();
  const ref = useRef<HTMLDivElement>(null);
  // What was unread when the list opened keeps its glow while it's open, even after it is marked read.
  const [fresh] = useState(() => new Set(items.filter((n) => !n.read).map((n) => n.id)));
  useEffect(() => {
    onSeen();
  }, [onSeen]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // Defer so the click that opened the panel doesn't immediately close it.
    const t = setTimeout(() => window.addEventListener("pointerdown", onDown), 0);
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <motion.div
      ref={ref}
      role="dialog"
      aria-label="Notifications"
      className="absolute top-[calc(100%+12px)] right-0 z-50 w-[min(360px,calc(100vw-32px))] origin-top-right overflow-hidden rounded-2xl border border-white/10 bg-[#0d1230]/95 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9),0_0_40px_-10px_rgba(255,137,4,0.25)] backdrop-blur-xl"
      initial={{ clipPath: "inset(0 0 100% 0 round 16px)", opacity: 0.6, y: -6 }}
      animate={{ clipPath: "inset(0 0 0% 0 round 16px)", opacity: 1, y: 0 }}
      exit={{ clipPath: "inset(0 0 100% 0 round 16px)", opacity: 0, transition: { duration: 0.3, ease: "easeIn" } }}
      transition={{ duration: 0.55, ease: EASE }}>
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
        <p className="font-mono text-xs tracking-[0.2em] text-[#8fa3e8] uppercase">Whispers from the dark</p>
        {fresh.size > 0 && <span className="rounded-full bg-ember/15 px-2 py-0.5 font-mono text-[11px] text-ember">{fresh.size} new</span>}
      </div>
      {items.length === 0 && <p className="px-5 py-6 text-[13px] text-white/50">The dead are quiet. Nothing has stirred yet.</p>}
      <ul className="max-h-[min(70vh,520px)] overflow-y-auto">
        {items.map((n, i) => (
          <motion.li
            key={n.id}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.15 + Math.min(i, 8) * 0.07, duration: 0.4, ease: EASE }}>
            <button
              type="button"
              disabled={!n.graveId}
              onClick={() => {
                if (!n.graveId) return;
                onClose();
                openGrave(n.graveId);
              }}
              className={cn(
                "flex w-full gap-3 border-b border-white/5 px-5 py-3.5 text-left transition-colors last:border-0 enabled:hover:bg-white/[0.04]",
                fresh.has(n.id) && "bg-ember/[0.06]",
              )}>
              <span className="relative mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-white/[0.04]" aria-hidden>
                {KIND_ICON[n.kind] === "bell" ? (
                  <BellIcon className="size-4 text-ember" />
                ) : (
                  <Image
                    src={NOTICE_ICON[KIND_ICON[n.kind] as "banshee" | "candle" | "raven"]}
                    alt=""
                    sizes="28px"
                    unoptimized
                    className="h-7 w-auto object-contain"
                  />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-white">{n.title}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-white/55">{n.body}</span>
                <span className="mt-1 block font-mono text-[11px] text-white/35">{timeAgo(n.createdAt)}</span>
              </span>
            </button>
          </motion.li>
        ))}
      </ul>
    </motion.div>
  );
}

/** The pill's bell: tolls and swings when pressed, and swings once on arrival. */
function Bell({ delay, unread, open, onRing }: { delay: number; unread: number; open: boolean; onRing: () => void }) {
  const [bellScope, animateBell] = useAnimate();

  const ring = () => {
    playBellToll();
    if (bellScope.current) {
      animateBell(bellScope.current, { rotate: [0, 22, -18, 12, -8, 4, 0] }, { duration: 1.2, ease: "easeOut" });
    }
    onRing();
  };

  return (
    <button
      type="button"
      onClick={ring}
      aria-label={`Notifications${unread > 0 ? `, ${unread} new` : ""}`}
      aria-expanded={open}
      className="relative grid size-10 place-items-center rounded-full border border-ember/70 bg-ember/10 text-ember transition-colors hover:bg-ember/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember">
      <motion.span
        ref={bellScope}
        className="grid size-6 place-items-center rounded-full bg-ember text-[#05071a]"
        style={{ transformOrigin: "50% 15%" }}
        initial={{ rotate: 0 }}
        // On arrival the bell swings once, as if someone just walked past it.
        animate={{ rotate: [0, 18, -14, 9, -5, 0] }}
        transition={{ delay: delay + 0.6, duration: 1.4 }}>
        <BellIcon className="size-4" />
      </motion.span>
      {unread > 0 && <span className="absolute top-0.5 right-0.5 size-2.5 rounded-full bg-[#e5372b] ring-2 ring-[#05071a]" aria-hidden />}
    </button>
  );
}

/** What the pill holds once someone is signed in: the bell, their avatar, name and login, and a way out. */
function SoulPill({
  delay,
  soul,
  unread,
  open,
  onRing,
  onSignOut,
}: {
  delay: number;
  soul: { name: string; login: string; avatarIndex: number };
  unread: number;
  open: boolean;
  onRing: () => void;
  onSignOut: () => void;
}) {
  const { go, scene } = useScene();

  return (
    <>
      <Bell delay={delay} unread={unread} open={open} onRing={onRing} />

      <button
        type="button"
        onClick={() => {
          if (scene === "profile") return;
          playWhoosh(0.6);
          go("profile");
        }}
        aria-label="Your profile"
        aria-current={scene === "profile" ? "page" : undefined}
        className="flex min-w-0 items-center gap-2.5 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ember">
        <motion.span
          id="topbar-avatar"
          className="relative block size-10 shrink-0 overflow-hidden rounded-[10px]"
          initial={{ scale: 0, rotate: -20 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ delay: delay + 0.25, type: "spring", stiffness: 260, damping: 16 }}>
          <Image src={AVATARS[soul.avatarIndex]} alt="" fill sizes="40px" unoptimized className="object-cover" />
        </motion.span>
        <span className="hidden min-w-0 max-w-[150px] leading-tight min-[420px]:block">
          <span className="block truncate font-mono text-[13px] font-medium text-white [-webkit-text-stroke:0.3px_currentColor]">{soul.name}</span>
          <span className="block truncate font-mono text-[13px] text-white/85">{soul.login}</span>
        </span>
      </button>

      <button
        type="button"
        onClick={onSignOut}
        aria-label="Sign out"
        title="Sign out"
        className="grid size-8 shrink-0 place-items-center rounded-full border border-white/20 text-white/60 transition-colors hover:border-ember/70 hover:text-ember focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember">
        <svg
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden>
          <path d="M9 4.5H6.5A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5H9M14 8l4 4-4 4M18 12H9.5" />
        </svg>
      </button>
    </>
  );
}

/** The signed-out invitation: same shell as the user pill, a GitHub mark in the bell's ember ring. */
function SignInPill() {
  const startSignIn = useStartSignIn();
  return (
    <button
      type="button"
      onClick={() => startSignIn()}
      aria-label="Sign in with GitHub"
      className="flex items-center gap-3 rounded-full text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ember">
      <span className="grid size-10 shrink-0 place-items-center rounded-full border border-ember/70 bg-ember/10 text-ember transition-colors group-hover:bg-ember/20">
        <GithubMark className="size-5" />
      </span>
      <span className="hidden font-mono text-[13px] font-medium text-white [-webkit-text-stroke:0.3px_currentColor] min-[420px]:block">
        Sign in with GitHub
      </span>
    </button>
  );
}

/**
 * The visitor's pill in the top-right. Signed in, it holds the bell and their GitHub avatar, name
 * and login (which open the profile). Signed out, it invites them to sign in. While we're still
 * asking who they are, the empty shell keeps its place so nothing shifts when the answer arrives.
 */
function UserPill({ delay }: { delay: number }) {
  const soul = useSoul();
  // After signing out, the signed-out pill arrives with the same entrance as the rest of the bar.
  const [justSignedOut, setJustSignedOut] = useState(false);
  const [open, setOpen] = useState(false);
  const notices = useNotifications();

  const closeList = useCallback(() => setOpen(false), []);

  const signOut = () => {
    setJustSignedOut(true);
    setOpen(false);
    void soul.logout();
  };

  return (
    <motion.div
      className="relative ml-auto"
      initial={{ opacity: 0, x: 40, filter: "blur(6px)" }}
      animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
      transition={{ delay, duration: 0.9, ease: EASE }}>
      <div
        className={cn(
          "group flex h-[58px] items-center gap-3 rounded-full border border-white/70 bg-[#05071a]/60 py-2 pr-5 pl-2 backdrop-blur-sm",
          soul.status === "loading" && "w-[58px] min-[420px]:w-[216px]",
        )}
        aria-busy={soul.status === "loading" || undefined}>
        {soul.status === "signed-in" && (
          <SoulPill
            delay={delay}
            soul={soul.soul}
            unread={notices.unread}
            open={open}
            onRing={() => setOpen((o) => !o)}
            onSignOut={signOut}
          />
        )}
        {soul.status === "signed-out" && (
          <motion.div
            key="signed-out"
            className="flex items-center"
            initial={justSignedOut ? { opacity: 0, x: 40, filter: "blur(6px)" } : false}
            animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
            transition={{ duration: 0.9, ease: EASE }}>
            <SignInPill />
          </motion.div>
        )}
      </div>
      <AnimatePresence>
        {soul.status === "signed-in" && open && <Notifications items={notices.notifications} onClose={closeList} onSeen={notices.markRead} />}
      </AnimatePresence>
    </motion.div>
  );
}

/** The top bar shared by the graveyard and the profile. It stays put while the page below changes. */
export function TopBar({ intro }: { intro: boolean }) {
  const { go, query, setQuery } = useScene();
  const t = (s: number) => (intro ? s : 0);

  return (
    <header className="relative z-20 flex flex-wrap items-center gap-x-4 gap-y-5 sm:gap-x-[72px] px-5 pt-8 pb-7 sm:px-10 lg:h-[127px] lg:flex-nowrap lg:px-[110px] lg:py-0">
      <button
        type="button"
        onClick={() => go("landing")}
        aria-label="Revenant, back to the gates"
        className="rounded-lg outline-offset-8 focus-visible:outline-2 focus-visible:outline-ember">
        <RevenantLogo className="w-[160px] sm:w-[220px]" intro={false} heading={false} />
      </button>

      <motion.label
        className={cn("order-last block w-full sm:w-[308px] lg:order-none")}
        initial={{ clipPath: "inset(0 100% 0 0 round 999px)", opacity: 0 }}
        animate={{ clipPath: "inset(0 0% 0 0 round 999px)", opacity: 1 }}
        transition={{ delay: t(TOPBAR_T.search), duration: 0.9, ease: EASE }}>
        <span className="sr-only">Search the dead</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the dead"
          className="h-10 w-full rounded-full border border-white/75 bg-transparent px-5 text-[15px] text-white placeholder:text-white/45 transition-shadow outline-none focus:border-ember focus:shadow-[0_0_0_3px_rgba(255,137,4,0.25),0_0_24px_rgba(255,137,4,0.25)]"
        />
      </motion.label>

      <UserPill delay={t(TOPBAR_T.pill)} />

      <motion.div
        className="absolute inset-x-0 bottom-0 h-px origin-left bg-[#1c2542]"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ delay: t(TOPBAR_T.rule), duration: 1.2, ease: EASE }}
        aria-hidden
      />
    </header>
  );
}
