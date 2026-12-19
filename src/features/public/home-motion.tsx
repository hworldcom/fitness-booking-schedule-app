"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

export function HomeMotion({ children }: { children: ReactNode }) {
  const sceneRef = useRef<HTMLElement>(null);
  const collageRef = useRef<HTMLDivElement>(null);
  const ballRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const scene = sceneRef.current;
    const collage = collageRef.current;
    const ball = ballRef.current;
    const control = controlRef.current;
    const search = scene?.querySelector(".movx-search-form");
    if (!scene || !collage || !ball || !control || !search) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let flight: Animation | null = null;
    let nextThrow: number | undefined;

    for (const piece of collage.querySelectorAll<HTMLElement>(
      ".movx-float, .movx-reel",
    )) {
      piece.style.setProperty("--tempo", String(0.86 + Math.random() * 0.28));
      piece.style.setProperty("--phase", `${-Math.random() * 3}s`);
    }

    function scheduleThrow(wait: number) {
      nextThrow = window.setTimeout(throwBall, wait);
    }

    const throwBall = () => {
      nextThrow = undefined;
      if (
        reducedMotion.matches ||
        scene.hasAttribute("data-motion-paused") ||
        typeof ball.animate !== "function"
      )
        return;

      const bounds = collage.getBoundingClientRect();
      const ballSize = ball.offsetWidth;
      const fromLeft = Math.random() < 0.5;
      const outsideLeft = -ballSize * 1.25;
      const outsideRight = bounds.width + ballSize * 0.28;
      const start = fromLeft ? outsideLeft : outsideRight;
      const end = fromLeft ? outsideRight : outsideLeft;
      const lowerLane = bounds.bottom - search.getBoundingClientRect().bottom;
      const rise = Math.min(
        37 + Math.random() * 30,
        Math.max(12, lowerLane - ballSize - 12),
      );
      const spin = (fromLeft ? 1 : -1) * (190 + Math.random() * 130);
      const frames = Array.from({ length: 11 }, (_, index) => {
        const progress = index / 10;
        const x = start + (end - start) * progress;
        const y = -4 * rise * progress * (1 - progress);
        return {
          transform: `translate(${x}px, ${y}px) rotate(${spin * progress}deg)`,
        };
      });
      flight = ball.animate(frames, { duration: 1500 + Math.random() * 850 });
      flight.onfinish = () => {
        flight = null;
        scheduleThrow(2200 + Math.random() * 3400);
      };
    };

    const syncMotion = () => {
      if (reducedMotion.matches || scene.hasAttribute("data-motion-paused")) {
        window.clearTimeout(nextThrow);
        nextThrow = undefined;
        if (reducedMotion.matches) {
          flight?.cancel();
          flight = null;
        } else {
          flight?.pause();
        }
      } else if (flight) {
        flight.play();
      } else if (nextThrow === undefined) {
        scheduleThrow(450 + Math.random() * 750);
      }
    };

    const toggleMotion = () => {
      const paused = scene.toggleAttribute("data-motion-paused");
      control.setAttribute(
        "aria-label",
        paused ? "Play motion" : "Pause motion",
      );
      syncMotion();
    };

    scene.setAttribute("data-motion-ready", "");
    control.addEventListener("click", toggleMotion);
    reducedMotion.addEventListener("change", syncMotion);
    syncMotion();

    return () => {
      scene.removeAttribute("data-motion-ready");
      scene.removeAttribute("data-motion-paused");
      control.setAttribute("aria-label", "Pause motion");
      control.removeEventListener("click", toggleMotion);
      reducedMotion.removeEventListener("change", syncMotion);
      window.clearTimeout(nextThrow);
      if (flight) {
        flight.onfinish = null;
        flight.cancel();
      }
    };
  }, []);

  return (
    <section
      ref={sceneRef}
      className="movx-hero"
      aria-labelledby="home-discovery-title"
    >
      <div ref={collageRef} className="movx-backdrop" aria-hidden="true">
        <div className="movx-float movx-foliage movx-plane-leaves" />
        <div className="movx-float movx-foliage movx-palm-leaves" />
        <div className="movx-orbit orbit-near" />
        <div className="movx-orbit orbit-far" />
        <div className="movx-float movx-wraps" />
        <div className="movx-float movx-pads" />
        <div className="movx-float movx-gi" />
        <div className="movx-reel movx-reel-dojo" />
        <div className="movx-reel movx-reel-park" />
        <div className="movx-float movx-muay-thai" />
        <div className="movx-float movx-jiu-jitsu" />
        <div className="movx-float movx-boxer" />
        <div className="movx-float movx-glove" />
        <div className="movx-float movx-mouthguard" />
        <div ref={ballRef} className="movx-ball" />
      </div>
      {children}
      <button
        ref={controlRef}
        className="movx-motion-button"
        type="button"
        aria-label="Pause motion"
      >
        <Pause className="movx-pause-icon" size={17} aria-hidden="true" />
        <Play className="movx-play-icon" size={17} aria-hidden="true" />
      </button>
    </section>
  );
}
