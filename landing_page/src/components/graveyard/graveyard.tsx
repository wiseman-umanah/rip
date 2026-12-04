"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useRef, useState } from "react";

import { GraveCard } from "@/components/graveyard/grave-card";
import { useScene } from "@/components/scene";
import { useGravesStore } from "@/lib/graves-store";
import { useProgress } from "@/lib/progress";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Entrance timeline, in seconds from when the page appears. On arrival from the landing page the
 * logo's flight (1.25s) overlaps the start, so the page assembles around it as it lands. When
 * coming back from the profile (`quick`), everything starts about a second sooner.
 */
/** How long the visitor must stop typing before the server is asked. */
const SEARCH_DEBOUNCE_MS = 300;
/** Placeholder headstones shown while the first page is on its way. */
const PLACEHOLDERS = 10;

const T = { title: 1.0, subtitle: 1.6, status: 1.9, cards: 1.5 };

function Title({ text, start }: { text: string; start: number }) {
  return (
    <h1 className="flash-text font-mono text-[34px] leading-none font-medium tracking-tight text-white [-webkit-text-stroke:1.2px_currentColor] sm:text-[44px]">
      <span className="sr-only">{text}</span>
      {/* Letters animate one by one, but words stay whole so the line only breaks between them. */}
      {text.split(" ").map((word, w, words) => {
        const offset = words.slice(0, w).join(" ").length + (w ? 1 : 0);
        return (
          <Fragment key={w}>
            <span className="inline-block whitespace-nowrap" aria-hidden>
              {word.split("").map((ch, i) => (
                <motion.span
                  key={i}
                  className="inline-block"
                  initial={{ opacity: 0, y: 26, filter: "blur(8px)" }}
                  animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                  transition={{ delay: start + (offset + i) * 0.035, duration: 0.6, ease: EASE }}>
                  {ch}
                </motion.span>
              ))}
            </span>
            {w < words.length - 1 && " "}
          </Fragment>
        );
      })}
    </h1>
  );
}

/** "> showing 9/9 spirits · …", typed out like a terminal, with a blinking cursor. */
function StatusLine({ text, start }: { text: string; start: number }) {
  const [shown, setShown] = useState(0);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setStarted(true), start * 1000);
    return () => clearTimeout(t);
  }, [start]);

  useEffect(() => {
    if (!started) return;
    if (shown >= text.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), 22);
    return () => clearTimeout(t);
  }, [started, shown, text.length]);

  // When the line changes (search, a grave rising), retype from where the two texts differ.
  const [prev, setPrev] = useState(text);
  if (prev !== text) {
    setPrev(text);
    let same = 0;
    while (same < text.length && same < prev.length && text[same] === prev[same]) same++;
    setShown(Math.min(shown, same));
  }

  return (
    <p className="mt-1.5 text-[15px] text-[#22b34c] sm:text-base" aria-live="polite">
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {text.slice(0, shown)}
        {started && <span className="caret-blink ml-0.5 inline-block h-[1.05em] w-[0.5em] translate-y-[0.15em] bg-[#22b34c]" />}
      </span>
    </p>
  );
}

/**
 * The Public Graveyard: the title and status type themselves and the graves rise out of the ground
 * in waves. Leaving for the profile, they sink back down.
 */
export function Graveyard({ quick }: { quick: boolean }) {
  const reduceMotion = useReducedMotion();
  const { query, openGrave } = useScene();
  const progress = useProgress();
  const [shift] = useState(quick ? 1.0 : 0);
  const at = (s: number) => Math.max(0, s - shift);
  const [introDone, setIntroDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setIntroDone(true), (Math.max(0, T.cards - shift) + 1.6) * 1000);
    return () => clearTimeout(t);
  }, [shift]);

  const store = useGravesStore();
  const { graves, totals, status, more, nextCursor, params } = store;

  // The first visit asks at once (sharing the landing prefetch); later changes wait for the typing to stop.
  const askedOnce = useRef(false);
  const { search, prefetchFirstPage } = store;
  useEffect(() => {
    const q = query.trim();
    const ask = () => (q ? search({ query: q }) : void prefetchFirstPage());
    if (!askedOnce.current) {
      askedOnce.current = true;
      ask();
      return;
    }
    const t = setTimeout(ask, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, search, prefetchFirstPage]);

  const waiting = graves.length === 0 && (status === "idle" || status === "loading");
  const failed = status === "error";
  const risenHere = graves.filter((g) => progress.risen.includes(g.id)).length;
  const banshees = totals.banshees;
  const status_line = waiting
    ? "> summoning the restless…"
    : failed && graves.length === 0
      ? "> the spirits are silent"
      : `> showing ${totals.matching}/${totals.all} spirits · ${banshees} banshee${banshees === 1 ? "" : "s"} · ${totals.risen + risenHere} risen`;
  const searched = params.query ?? "";
  const entrance = (y: number) => (reduceMotion ? { initial: false as const } : { initial: { opacity: 0, y }, animate: { opacity: 1, y: 0 } });

  return (
    <motion.main
      className="relative z-10 px-5 pt-10 sm:px-10 lg:px-[80px] lg:pt-[44px]"
      exit={{ opacity: 0, transition: { delay: 0.35, duration: 0.35 } }}>
      <Title text="The Public Graveyard" start={at(T.title)} />
      <motion.p
        className="mt-3 text-base text-[#a3a8b8]"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: at(T.subtitle), duration: 0.8, ease: EASE }}>
        Abandoned open-source projects, waiting for someone to finish what they started.
      </motion.p>
      <StatusLine text={status_line} start={at(T.status)} />

      <ul className="mt-14 grid grid-cols-1 gap-[22px] min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        <AnimatePresence mode="popLayout" propagate>
          {graves.map((grave, i) => (
            <motion.li
              key={grave.id}
              layout
              // Leaving: the graves sink back into the earth, in a ripple.
              exit={{ opacity: 0, y: 90, scale: 0.92, transition: { duration: 0.45, delay: i * 0.025, ease: "easeIn" } }}
              transition={{ layout: { duration: 0.5, ease: EASE } }}>
              <GraveCard
                grave={grave}
                risen={progress.risen.includes(grave.id)}
                delay={reduceMotion ? 0 : introDone ? Math.min((i % 20) * 0.05, 0.6) : at(T.cards) + i * 0.09}
                onOpen={() => openGrave(grave.id)}
              />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {waiting && (
        <ul role="status" aria-label="Digging up the graves" className="mt-14 grid grid-cols-1 gap-[22px] min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: PLACEHOLDERS }, (_, i) => (
            <li key={i} aria-hidden className="h-[340px] rounded-[28px] bg-[#0a0c20] p-4 motion-safe:animate-pulse">
              <div className="mx-auto mt-10 h-[96px] w-[122px] rounded-t-[50px] bg-white/5" />
              <div className="mx-auto mt-8 h-4 w-2/3 rounded bg-white/5" />
              <div className="mx-auto mt-3 h-3 w-5/6 rounded bg-white/5" />
            </li>
          ))}
        </ul>
      )}
      {failed && (
        <motion.div role="alert" className="mt-10 flex flex-wrap items-center gap-4 font-mono text-sm text-white/60" {...entrance(10)}>
          <span>The gravedigger lost the path. The dead are out of reach for now.</span>
          <button
            type="button"
            onClick={store.retry}
            className="rounded-full border border-ember px-5 py-2 text-ember outline-offset-2 hover:bg-ember/10 focus-visible:outline-2 focus-visible:outline-ember">
            Try again
          </button>
        </motion.div>
      )}
      {status === "loaded" && graves.length === 0 &&
        (searched ? (
          <p className="mt-10 font-mono text-sm text-white/50">No spirit answers to “{searched}”. The dead keep their secrets.</p>
        ) : (
          <p className="mt-10 font-mono text-sm text-white/50">No graves have been dug yet. The ground is still.</p>
        ))}
      {nextCursor && !failed && (
        <motion.div className="mt-12 flex flex-wrap items-center justify-center gap-4 pb-6" {...entrance(10)}>
          {more === "error" && <span role="alert" className="font-mono text-sm text-white/60">The earth would not give way.</span>}
          <button
            type="button"
            onClick={more === "error" ? store.retry : store.loadMore}
            disabled={more === "loading"}
            aria-busy={more === "loading"}
            className="h-11 rounded-full border border-ember px-8 font-mono text-sm text-ember outline-offset-2 hover:bg-ember/10 focus-visible:outline-2 focus-visible:outline-ember disabled:opacity-60">
            {more === "loading" ? "Digging…" : more === "error" ? "Dig deeper — try again" : "Dig deeper"}
          </button>
        </motion.div>
      )}
    </motion.main>
  );
}
