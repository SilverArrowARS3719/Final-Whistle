import { AnimatePresence, motion, useReducedMotionConfig, type TargetAndTransition } from 'motion/react'

/** card: holds the red card up · hide: ducks out of sight · shades: sunglasses on, looking away (nobody's reading your password) */
export type Pose = 'wave' | 'point' | 'cheer' | 'think' | 'whistle' | 'card' | 'hide' | 'shades'

// Kicko is a rendered photo, so his "poses" are movement: a bob, a lean, a jump, a duck.
const MOVES: Record<Pose, TargetAndTransition> = {
  wave: { y: [0, -4, 0], rotate: [-2, 2, -2], transition: { duration: 2.6, repeat: Infinity, ease: 'easeInOut' } },
  point: { rotate: -6, x: -4, y: 0, transition: { type: 'spring', stiffness: 200, damping: 14 } },
  cheer: { y: [0, -16, 0], transition: { duration: 0.8, repeat: Infinity, ease: 'easeOut' } },
  think: { rotate: 5, y: 2, transition: { type: 'spring', stiffness: 160, damping: 16 } },
  whistle: { scale: [1, 1.04, 1], transition: { duration: 1.2, repeat: Infinity } },
  card: { rotate: [-1, 1, -1], scale: 1.03, transition: { duration: 3, repeat: Infinity, ease: 'easeInOut' } },
  hide: { y: '70%', rotate: 8, opacity: 0.25, transition: { type: 'spring', stiffness: 220, damping: 22 } },
  shades: { rotate: -9, x: 6, rotateY: 28, transition: { type: 'spring', stiffness: 200, damping: 18 } }, // turns his head away
}

/** Kicko, the panda referee: the game's mascot. */
export default function Kicko({ pose = 'wave', size = 160 }: { pose?: Pose; size?: number }) {
  const reduce = useReducedMotionConfig()
  const alt = pose === 'hide' ? 'Kicko, the panda referee, looking away'
    : pose === 'shades' ? 'Kicko, the panda referee, in sunglasses and looking away'
    : 'Kicko, the panda referee mascot, holding a red card'
  return (
    <motion.div className="kicko" style={{ width: size, height: size * (314 / 348), transformPerspective: 600 }} animate={reduce ? (pose === 'hide' ? { opacity: 0.25 } : {}) : MOVES[pose]}>
      <img src="img/kicko.jpg" alt={alt} draggable={false} />
      {/* sunglasses drawn over his eye patches, in the photo's own pixel space */}
      <AnimatePresence>
        {pose === 'shades' && (
          <motion.svg
            key="shades" className="kicko-shades" viewBox="0 0 348 314" aria-hidden
            initial={reduce ? { opacity: 0 } : { y: -60, opacity: 0, rotate: -12 }}
            animate={{ y: 0, opacity: 1, rotate: 0 }}
            exit={reduce ? { opacity: 0 } : { y: -60, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 16 }}
          >
            <path d="M96 76 L124 80 M240 74 L212 78" stroke="#0b0b0c" strokeWidth="5" strokeLinecap="round" />
            <path d="M172 80 Q182 72 192 79" stroke="#0b0b0c" strokeWidth="6" fill="none" strokeLinecap="round" />
            <path d="M122 70 H174 Q178 70 177 76 L172 96 Q169 106 158 106 H138 Q125 106 122 94 Z" fill="#0b0b0c" stroke="#2a2a2e" strokeWidth="2" />
            <path d="M190 68 H238 Q242 68 241 74 L236 94 Q233 104 222 104 H204 Q192 104 190 92 Z" fill="#0b0b0c" stroke="#2a2a2e" strokeWidth="2" />
            <path d="M130 76 L148 76 M198 74 L214 74" stroke="#fff" strokeOpacity="0.45" strokeWidth="4" strokeLinecap="round" />
          </motion.svg>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
