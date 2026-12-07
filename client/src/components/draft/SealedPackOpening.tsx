import { useId, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";

import type { DraftCardInstance, DraftPoolGroup, DraftPlayerView } from "../../adapter/draft-adapter";
import { CardFoilImage } from "../animation/cardVfx/CardFoilOverlay";
import { useDraftCardFace } from "./DraftCardFace";
import { menuButtonClass } from "../menu/buttonStyles";
import { getCardImageSrcSetProps } from "../card/cardImageSrcSet.ts";
import { POOL_GROUP_LABEL_KEYS } from "./poolGroupLabels";
import { initialPackReveal, packRevealReducer } from "./packReveal";

interface SealedPackOpeningProps {
  view: DraftPlayerView;
  onComplete: () => void;
}

const GRID_CLASS = "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7";
const CARD_ASPECT = "aspect-[488/680]";
const PACK_SURFACE = "border border-amber-200/35 bg-[linear-gradient(145deg,#713f12,#b45309_45%,#451a03)] shadow-[0_24px_50px_rgba(0,0,0,0.45)]";
const PACK_ORIGIN_Y = 180;
const PACK_ORIGIN = { top: PACK_ORIGIN_Y };
const PACK_POSITION = "absolute left-1/2 w-52 max-w-[70%] aspect-[5/7] -translate-x-1/2 -translate-y-1/2";
const PRIMARY_BUTTON = menuButtonClass({ tone: "emerald", size: "sm", className: "max-sm:px-2.5" });
const SECONDARY_BUTTON = menuButtonClass({ tone: "slate", size: "sm", className: "max-sm:px-2.5" });
const REVEAL_SCROLL_QUERY = "(width < 820px)";

function PullCard({ card }: { card: DraftCardInstance }) {
  const { src, isLoading, rungs, advanceFailedSource, ownerFace } = useDraftCardFace(
    card.name,
    { setCode: card.set_code, collectorNumber: card.collector_number },
    card.printing,
  );

  return (
    <span className={`relative block overflow-hidden rounded-[10px] bg-slate-900 ring-1 ring-white/10 ${CARD_ASPECT}`}>
      {isLoading || !src ? (
        <span className="flex h-full items-center justify-center px-1 text-center text-xs text-white/60">
          {card.name}
        </span>
      ) : (
        <CardFoilImage
          key={src}
          ownerFace={ownerFace}
          src={src}
          {...getCardImageSrcSetProps(src, rungs)}
          alt={card.name}
          draggable={false}
          onError={() => advanceFailedSource?.(src)}
          className="h-full w-full object-cover"
        />
      )}
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-5">
        <span className="line-clamp-1 text-[10px] leading-tight text-white/85">{card.name}</span>
      </span>
    </span>
  );
}

function PackBack({ onOpen, reduceMotion }: { onOpen: () => void; reduceMotion: boolean }) {
  const { t } = useTranslation("draft");

  return (
    <div className={PACK_POSITION} style={PACK_ORIGIN}>
      <motion.button
        type="button"
        aria-label={t("sealedOpening.openPackArt")}
        onClick={onOpen}
        animate={reduceMotion ? undefined : { y: [0, -6, 0], rotate: [-1, 1, -1] }}
        transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        whileTap={reduceMotion ? undefined : { scale: 0.97 }}
        className={`relative flex h-full w-full items-center justify-center rounded-[18px] focus-visible:ring-[3px] focus-visible:ring-amber-200/50 ${PACK_SURFACE}`}
      >
        <span className="absolute inset-3 rounded-[12px] border border-amber-100/25" />
        <span className="absolute inset-x-0 top-[16%] border-t-2 border-dashed border-amber-100/35" />
        <span aria-hidden="true" className="relative flex h-20 w-20 items-center justify-center rounded-full border border-amber-100/45 bg-amber-950/35 text-3xl text-amber-100 shadow-[inset_0_1px_10px_rgba(0,0,0,0.45)]">
          ✦
        </span>
      </motion.button>
    </div>
  );
}

function PackTear({ onComplete }: { onComplete: () => void }) {
  return (
    <div aria-hidden="true" data-sealed-tear className={`pointer-events-none ${PACK_POSITION}`} style={PACK_ORIGIN}>
      <motion.div
        data-sealed-tear-drop
        className={`absolute inset-x-0 bottom-0 top-[16%] rounded-b-[18px] ${PACK_SURFACE}`}
        initial={{ y: 0, scale: 1, opacity: 1 }}
        animate={{ y: 220, scale: 0.92, opacity: 0 }}
        transition={{ duration: 0.52, delay: 0.38, ease: [0.55, 0, 0.9, 0.6] }}
        onAnimationComplete={onComplete}
      />
      <motion.div
        className={`absolute inset-x-0 top-0 h-[16%] origin-bottom-right rounded-t-[18px] ${PACK_SURFACE}`}
        initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
        animate={{ x: [0, 6, 120], y: [0, -6, -140], rotate: [0, -3, 24], opacity: [1, 1, 0] }}
        transition={{ duration: 0.52, times: [0, 0.35, 1], ease: [0.3, 0.6, 0.4, 1] }}
      />
      <motion.div
        className="absolute -inset-x-4 top-[16%] h-2 -translate-y-1/2 rounded-full bg-amber-100 blur-[4px]"
        initial={{ opacity: 0, scaleX: 0.2 }}
        animate={{ opacity: [0, 1, 0], scaleX: [0.2, 1, 1.1] }}
        transition={{ duration: 0.42, times: [0, 0.4, 1], ease: "easeOut" }}
      />
    </div>
  );
}

const RARITY_GLOW = [
  "0 0 0 2px rgba(251,191,36,0.35), 0 0 28px 6px rgba(251,191,36,0.25), 0 24px 50px rgba(0,0,0,0.5)",
  "0 0 0 3px rgba(251,191,36,0.75), 0 0 48px 14px rgba(251,191,36,0.45), 0 24px 50px rgba(0,0,0,0.5)",
];

function Spotlight({ card, button, glow, onAdvance }: {
  card: DraftCardInstance;
  button: RefObject<HTMLButtonElement | null>;
  glow: boolean;
  onAdvance: () => void;
}) {
  return (
    <motion.div layoutId={card.instance_id} className="w-full [perspective:1000px]">
      <motion.button
        ref={button}
        type="button"
        aria-label={card.name}
        data-sealed-spotlight
        onClick={onAdvance}
        className="relative block w-full rounded-[10px] shadow-xl focus-visible:outline-2 focus-visible:outline-emerald-200"
        initial={{ rotateY: 180, scale: 0.86 }}
        animate={{ rotateY: [180, -10, 0], scale: [0.86, 1.04, 1] }}
        transition={{ duration: 0.52, times: [0, 0.6, 1], ease: [0.3, 0.7, 0.3, 1] }}
      >
        {glow && (
          <motion.span
            aria-hidden="true"
            data-sealed-glow
            className="pointer-events-none absolute inset-0 rounded-[10px]"
            initial={{ boxShadow: RARITY_GLOW[0] }}
            animate={{ boxShadow: [...RARITY_GLOW, RARITY_GLOW[0]] }}
            transition={{ duration: 1.6, delay: 0.52, repeat: Infinity, ease: "easeInOut" }}
          />
        )}
        <PullCard card={card} />
      </motion.button>
    </motion.div>
  );
}

function GridCard({ card, stage, staggerIndex, handoff, onFanComplete }: {
  card: DraftCardInstance;
  stage: RefObject<HTMLDivElement | null>;
  staggerIndex: number | null;
  handoff: boolean;
  onFanComplete?: () => void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>();
  useLayoutEffect(() => {
    if (staggerIndex === null || !slot.current || !stage.current) return;
    const board = stage.current.getBoundingClientRect();
    const rect = slot.current.getBoundingClientRect();
    setOffset({
      x: board.left + board.width / 2 - (rect.left + rect.width / 2),
      y: board.top + PACK_ORIGIN_Y - (rect.top + rect.height / 2),
    });
  }, [stage, staggerIndex]);

  // Keep the same face mounted when the fan completes naturally.
  const fan = staggerIndex === null ? undefined : offset;
  return (
    <div ref={slot} className="absolute inset-0">
      {(staggerIndex === null || fan) && (
        <motion.div
          data-sealed-fan={fan ? "" : undefined}
          data-sealed-grid-face={fan ? undefined : ""}
          layoutId={handoff ? card.instance_id : undefined}
          initial={fan ? { ...fan, scale: 0.55, opacity: 0 } : false}
          animate={fan ? {
            x: [fan.x, fan.x, 0],
            y: [fan.y, fan.y - 260, 0],
            scale: [0.55, 0.62, 1],
            opacity: [0, 1, 1],
          } : undefined}
          transition={staggerIndex === null ? undefined : {
            duration: 0.76,
            delay: staggerIndex * 0.06,
            times: [0, 0.25, 1],
            ease: [0.2, 0.8, 0.2, 1],
          }}
          onAnimationComplete={onFanComplete && (() => {
            // An interrupted fan can finish after its card has unmounted.
            if (slot.current) onFanComplete();
          })}
        >
          <PullCard card={card} />
        </motion.div>
      )}
    </div>
  );
}

function OpenedAllPacks({ packs, startPackNumber, packCount, onFinish }: {
  packs: DraftCardInstance[][];
  startPackNumber: number;
  packCount: number;
  onFinish: () => void;
}) {
  const { t } = useTranslation("draft");

  return (
    <div className="flex flex-col gap-8">
      <div className="text-center">
        <h2 className="menu-display text-2xl text-white">{t("sealedOpening.pulls")}</h2>
      </div>
      {packs.map((cards, packOffset) => {
        const packNumber = startPackNumber + packOffset;
        return (
          <section key={packNumber} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-sm font-medium uppercase tracking-[0.18em] text-white/50">
                {t("sealedOpening.packProgress", { current: packNumber, total: packCount })}
              </p>
              <span className="text-sm text-white/45">{t("pack.cardsInPack", { count: cards.length })}</span>
            </div>
            <div className={GRID_CLASS}>
              {cards.map((card) => <PullCard key={card.instance_id} card={card} />)}
            </div>
          </section>
        );
      })}
      <div className="flex justify-center pt-2">
        <button type="button" onClick={onFinish} className={menuButtonClass({ tone: "emerald", size: "lg" })}>
          {t("sealedOpening.viewPool")}
        </button>
      </div>
    </div>
  );
}

function SealedPoolReview({ groups, poolSize, onComplete }: {
  groups: DraftPoolGroup[];
  poolSize: number;
  onComplete: () => void;
}) {
  const { t } = useTranslation("draft");
  const reduceMotion = useReducedMotion();
  const buildDeckButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    buildDeckButton.current?.focus({ preventScroll: true });
  }, []);

  return (
    <motion.div initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-7">
      <div className="text-center">
        <h2 className="menu-display text-3xl text-white">{t("sealedOpening.poolTitle")}</h2>
        <p className="mt-2 text-sm text-white/50">{t("sealedOpening.poolSubtitle", { count: poolSize })}</p>
      </div>
      {groups.map((group) => (
        <section key={group.kind}>
          <h3 className="mb-3 text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-slate-400">
            {t(POOL_GROUP_LABEL_KEYS[group.kind])} ({group.total})
          </h3>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
            {group.cards.map(({ card, count }, index) => (
              <motion.div
                key={card.instance_id}
                initial={reduceMotion ? false : { opacity: 0, y: 26, rotate: index % 2 ? 2 : -2 }}
                animate={{ opacity: 1, y: 0, rotate: 0 }}
                transition={{ delay: reduceMotion ? 0 : index * 0.045, type: "spring", stiffness: 230, damping: 22 }}
                className="relative"
              >
                <PullCard card={card} />
                {count > 1 && (
                  <span className="absolute right-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-black/75 px-1 text-[10px] font-bold text-white ring-1 ring-white/15">
                    {count}
                  </span>
                )}
              </motion.div>
            ))}
          </div>
        </section>
      ))}
      <div className="flex justify-center pt-2">
        <button type="button" ref={buildDeckButton} onClick={onComplete} className={menuButtonClass({ tone: "emerald", size: "lg" })}>
          {t("sealedOpening.buildDeck")}
        </button>
      </div>
    </motion.div>
  );
}

/** Displays the engine-provided sealed packs one at a time before deckbuilding. */
export function SealedPackOpening({ view, onComplete }: SealedPackOpeningProps) {
  const { t } = useTranslation("draft");
  const reduceMotion = useReducedMotion() === true;
  const packs = view.sealed_packs ?? [];
  const [packIndex, setPackIndex] = useState(0);
  const [openAllMode, setOpenAllMode] = useState(false);
  const [reveal, dispatch] = useReducer(packRevealReducer, initialPackReveal);
  const progressId = useId();
  const stage = useRef<HTMLDivElement>(null);
  const currentButton = useRef<HTMLButtonElement>(null);
  const nextPackButton = useRef<HTMLButtonElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const focusCurrent = useRef(false);
  const { phase, step, run, fanFrom, settle } = reveal;

  useLayoutEffect(() => {
    if (phase === "stepping" && (focusCurrent.current || document.activeElement === stage.current)) {
      currentButton.current?.focus({ preventScroll: true });
      focusCurrent.current = false;
    } else if (phase === "done") {
      nextPackButton.current?.focus({ preventScroll: true });
      focusCurrent.current = false;
    } else if (phase === "closed" && packIndex > 0) {
      openButton.current?.focus({ preventScroll: true });
    }
  }, [phase, step, packIndex]);

  if (packs.length === 0) return null;
  if (packIndex >= packs.length) {
    return (
      <div className="mx-auto w-full max-w-6xl py-4">
        <SealedPoolReview groups={view.pool_groups.type_groups} poolSize={view.pool.length} onComplete={onComplete} />
      </div>
    );
  }

  const cards = packs[packIndex];
  const packNumber = packIndex + 1;
  const cardCount = cards.length;
  const rarity = view.sealed_pack_rarity_groups?.[packIndex]?.[step];
  const spotlight = phase === "stepping" ? cards[step] : undefined;
  const buttonLabel = step + 1 === cardCount ? t("sealedOpening.seeThePack") : t("sealedOpening.nextCard");
  const canOpenAll = phase === "closed" && !openAllMode;

  const open = () => {
    stage.current?.focus({ preventScroll: true });
    if (window.matchMedia?.(REVEAL_SCROLL_QUERY).matches) {
      stage.current?.scrollIntoView({ block: "start", behavior: reduceMotion ? "instant" : "smooth" });
    }
    dispatch({ type: "open", reducedMotion: reduceMotion });
  };
  const advance = () => dispatch({ type: "advance", cardCount });
  const advanceFromBoard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (phase !== "stepping" || event.defaultPrevented || event.repeat
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const onBoard = event.target === event.currentTarget;
    const onCard = event.target === currentButton.current;
    if ((event.key === "ArrowRight" && (onBoard || onCard))
      || (onBoard && (event.key === "Enter" || event.key === " "))) {
      event.preventDefault();
      focusCurrent.current = true;
      advance();
    }
  };
  const skip = () => {
    if (phase === "done") {
      nextPackButton.current?.focus({ preventScroll: true });
      dispatch({ type: "finishFan" });
    } else {
      dispatch({ type: "skip" });
    }
  };
  const finishFan = () => {
    if (skipButton.current === document.activeElement) {
      nextPackButton.current?.focus({ preventScroll: true });
    }
    dispatch({ type: "fanDone", run });
  };
  const nextPack = () => {
    dispatch({ type: "reset" });
    setPackIndex((index) => index + 1);
  };

  return (
    <div className="mx-auto w-full max-w-6xl py-4 [--reveal-top:calc(4rem+env(safe-area-inset-top))] [--reveal-bottom:calc(4.75rem+env(safe-area-inset-bottom))]">
      <div className="mb-5 flex flex-col items-center gap-3 text-center">
        <div>
          <h1 className="menu-display text-3xl text-white">{t("sealedOpening.title")}</h1>
          <p className="mt-2 text-sm text-white/50">
            {t("sealedOpening.subtitle", { count: view.pack_count })}
          </p>
        </div>
        <button
          type="button"
          aria-hidden={!canOpenAll}
          tabIndex={canOpenAll ? undefined : -1}
          style={{ visibility: canOpenAll ? undefined : "hidden" }}
          onClick={() => setOpenAllMode(true)}
          className={SECONDARY_BUTTON}
        >
          {t("sealedOpening.openAllPacks")}
        </button>
      </div>
      {openAllMode ? (
        <OpenedAllPacks
          packs={packs.slice(packIndex)}
          startPackNumber={packNumber}
          packCount={packs.length}
          onFinish={() => setPackIndex(packs.length)}
        />
      ) : (
        <>
          <p id={progressId} className="mb-3 text-center text-sm font-medium uppercase tracking-[0.18em] text-white/50">
            {t("sealedOpening.packProgress", { current: packNumber, total: packs.length })}
          </p>
          <div
            ref={stage}
            tabIndex={0}
            role="region"
            aria-labelledby={progressId}
            onKeyDown={advanceFromBoard}
            className="relative isolate min-h-[400px] scroll-mt-(--reveal-top) rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-white/35"
            data-sealed-stage
          >
            <LayoutGroup key={packIndex}>
              {/* Reserve the final card slots through every reveal phase. */}
              <div className={GRID_CLASS}>
                {cards.map((card, index) => {
                  const fanning = fanFrom !== null && index >= fanFrom;
                  return (
                    <div
                      key={card.instance_id}
                      data-sealed-slot
                      aria-hidden={phase !== "done" || undefined}
                      className={`relative ${CARD_ASPECT} ${phase === "done" ? "" : "invisible"}`}
                    >
                      {phase === "done" && (
                        <GridCard
                          key={`${run}:${settle}`}
                          card={card}
                          stage={stage}
                          staggerIndex={fanning ? index - fanFrom : null}
                          handoff={settle === "animated" && !fanning}
                          onFanComplete={fanning && index === cardCount - 1 ? finishFan : undefined}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              {phase === "closed" && <PackBack onOpen={open} reduceMotion={reduceMotion} />}
              {phase === "tearing" && (
                <PackTear onComplete={() => dispatch({ type: "tearDone", run, cardCount })} />
              )}
              {spotlight && (
                // The absolute overlay leaves the reserved grid in flow. The width cap
                // leaves 8rem for controls and 6rem for the thumbnail row and spacing.
                <div className="pointer-events-none absolute inset-0">
                  <div className="flex flex-col items-center gap-2 pt-6 max-[820px]:sticky max-[820px]:top-(--reveal-top)">
                    <div className="pointer-events-auto relative z-10 w-[min(188px,53%)] max-[820px]:max-w-[max(64px,calc((100dvh-var(--reveal-top)-var(--reveal-bottom)-14rem)*488/680))] min-[820px]:absolute min-[820px]:top-6 min-[820px]:inset-x-0 min-[820px]:mx-auto">
                      <Spotlight
                        key={spotlight.instance_id}
                        card={spotlight}
                        button={currentButton}
                        glow={rarity === "rare" || rarity === "mythic"}
                        onAdvance={() => { focusCurrent.current = true; advance(); }}
                      />
                    </div>
                    <div role="group" aria-label={t("sealedOpening.pulls")} className="flex w-full justify-center gap-1.5 min-[820px]:absolute min-[820px]:inset-x-0 min-[820px]:top-72">
                      {cards.slice(0, step).map((card) => (
                        <motion.div
                          key={card.instance_id}
                          layoutId={card.instance_id}
                          className="min-w-0 w-[min(58px,12%)]"
                        >
                          <PullCard card={card} />
                        </motion.div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </LayoutGroup>
          </div>
          <div
            className={`mt-3 flex h-32 flex-col items-center justify-center gap-2 sm:h-24 ${phase === "tearing" || phase === "stepping" ? "max-[820px]:sticky max-[820px]:bottom-(--reveal-bottom) max-[820px]:z-20" : ""}`}
            data-sealed-controls
          >
            {phase === "closed" && (
              <button type="button" ref={openButton} onClick={open} className={PRIMARY_BUTTON}>
                {t("sealedOpening.openPack")}
              </button>
            )}
            {phase === "stepping" && (
              <p role="status" className="text-center text-sm text-white/65">
                {rarity
                  ? t("sealedOpening.cardProgress", { current: step + 1, total: cardCount, rarity: t(POOL_GROUP_LABEL_KEYS[rarity]) })
                  : t("sealedOpening.cardPosition", { current: step + 1, total: cardCount })}
              </p>
            )}
            {(phase === "tearing" || phase === "stepping" || phase === "done") && (
              <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2">
                {phase === "stepping" && (
                  <button type="button" onClick={advance} className={PRIMARY_BUTTON}>{buttonLabel}</button>
                )}
                {(phase === "tearing" || phase === "stepping") && (
                  <button type="button" onClick={() => dispatch({ type: "showAll", cardCount })} className={SECONDARY_BUTTON}>
                    {t("sealedOpening.showAll")}
                  </button>
                )}
                {(phase !== "done" || fanFrom !== null) && (
                  <button type="button" ref={skipButton} onClick={skip} className={SECONDARY_BUTTON}>
                    {t("sealedOpening.skipAnimation")}
                  </button>
                )}
                {phase === "done" && (
                  <button type="button" ref={nextPackButton} onClick={nextPack} className={PRIMARY_BUTTON}>
                    {packNumber === packs.length ? t("sealedOpening.viewPool") : t("sealedOpening.nextPack")}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
