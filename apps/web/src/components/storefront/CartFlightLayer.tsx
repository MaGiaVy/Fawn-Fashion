'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useStorefront, type FlightItem } from './StorefrontProvider';

function ClassicEnvelopeFlight({ flight }: { flight: FlightItem }) {
  const midX = (flight.startX + flight.endX) / 2;
  const arcPeakY = Math.min(flight.startY, flight.endY) - 140;

  // 1350ms total with initial 150ms lift-off pause (times: 0 -> 0.11 -> 0.52 -> 1)
  return (
    <motion.div
      aria-hidden="true"
      initial={{
        x: flight.startX - 28,
        y: flight.startY - 20,
        scale: 0.72,
        rotate: -6,
        opacity: 0,
      }}
      animate={{
        x: [flight.startX - 28, flight.startX - 28, midX - 28, flight.endX - 20],
        y: [flight.startY - 20, flight.startY - 30, arcPeakY, flight.endY - 14],
        scale: [0.72, 1.04, 0.96, 0.36],
        rotate: [-6, -2, 8, 16],
        opacity: [0, 1, 1, 0.2],
      }}
      exit={{ opacity: 0 }}
      transition={{
        duration: flight.durationMs / 1000,
        times: [0, 0.11, 0.54, 1],
        ease: [0.22, 1, 0.36, 1],
      }}
      className="pointer-events-none fixed left-0 top-0 z-[140] h-10 w-14 border border-roast bg-foam"
    >
      {/* Envelope flap & crimson wax seal */}
      <svg viewBox="0 0 56 40" className="h-full w-full" fill="none">
        <path d="M1 1L28 22L55 1" stroke="#1b1712" strokeWidth="1.2" />
        <path d="M1 39L20 22M55 39L36 22" stroke="#1b1712" strokeWidth="0.9" opacity="0.55" />
        <circle cx="28" cy="22" r="5" fill="#b3261e" />
        <circle cx="28" cy="22" r="2.2" fill="#f7f1e3" opacity="0.45" />
      </svg>
    </motion.div>
  );
}

function ModernStudioFlight({ flight }: { flight: FlightItem }) {
  const midX = flight.startX + (flight.endX - flight.startX) * 0.45;
  const arcPeakY = Math.min(flight.startY, flight.endY) - 110;

  // 1100ms studio viewfinder frame with 4 thin corner brackets & {size} tag
  return (
    <motion.div
      aria-hidden="true"
      initial={{
        x: flight.startX - 28,
        y: flight.startY - 34,
        scale: 0.85,
        opacity: 0,
      }}
      animate={{
        x: [flight.startX - 28, midX - 28, flight.endX - 20],
        y: [flight.startY - 34, arcPeakY, flight.endY - 24],
        scale: [0.85, 1.02, 0.35],
        opacity: [0, 1, 0.2],
      }}
      exit={{ opacity: 0 }}
      transition={{
        duration: flight.durationMs / 1000,
        times: [0, 0.48, 1],
        ease: [0.22, 1, 0.36, 1],
      }}
      className="pointer-events-none fixed left-0 top-0 z-[140] h-[68px] w-[54px] bg-bg p-1"
    >
      {/* 4 thin viewfinder corner brackets */}
      <span className="absolute left-0 top-0 h-2.5 w-2.5 border-l border-t border-ink" />
      <span className="absolute right-0 top-0 h-2.5 w-2.5 border-r border-t border-ink" />
      <span className="absolute bottom-0 left-0 h-2.5 w-2.5 border-b border-l border-ink" />
      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 border-b border-r border-ink" />

      <img
        src={flight.productImg}
        alt=""
        className="h-full w-full object-cover"
      />
      <span className="absolute bottom-0.5 right-0.5 bg-ink px-1 font-mono text-[8px] uppercase text-on-ink">
        {flight.size}
      </span>
    </motion.div>
  );
}

export function CartFlightLayer() {
  const { flights } = useStorefront();

  return (
    <AnimatePresence>
      {flights.map((flight) =>
        flight.era === 'classic' ? (
          <ClassicEnvelopeFlight key={flight.id} flight={flight} />
        ) : (
          <ModernStudioFlight key={flight.id} flight={flight} />
        ),
      )}
    </AnimatePresence>
  );
}
