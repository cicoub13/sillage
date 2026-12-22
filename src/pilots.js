// speed / turn / boost / armor : multiplicateurs autour de 1.
// build : réacteurs [modèle, x, y, z, rayon, longueur] et poste de pilotage (voir craft.js).
// gauges : jauges d'état, gauche et droite par défaut ; une seule si le réacteur est unique.
// voice : signature sonore du moteur (voir EngineVoice dans audio.js).
export const PILOTS = [
  {
    craft: 'Brise-Lame', pilot: 'Oda Verrin', color: 0xff6b4a, trim: 0x123c46,
    bio: 'Ancienne pilote de bac. Équilibrée, ne panique jamais.',
    speed: 1, turn: 1, boost: 1, armor: 1,
    build: { sled: 'manta', yokes: [[0, 1]], engines: [['ring', -4.3, 0.3, -8.5, 1.9, 4.6], ['ring', 4.3, 0.3, -8.5, 1.9, 4.6]] },
    voice: { pitch: 1, whine: 2500, whineGain: 1, howl: 0.5, rumble: 1, hiss: 1 },
  },
  {
    craft: 'Tocsin', pilot: 'Bram Ostrel', color: 0xe8b23a, trim: 0x2b2118,
    bio: 'Fondeur de cloches. Lourd, blindé, redoutable en ligne droite.',
    speed: 1.035, turn: 0.9, boost: 0.95, armor: 1.4,
    build: { sled: 'barge', engines: [['bell', -3.9, 0.6, -9, 2.1, 6.4], ['bell', 3.9, 0.6, -9, 2.1, 6.4]] },
    voice: { pitch: 0.72, whine: 1450, whineGain: 0.6, howl: 0.9, rumble: 1.5, hiss: 0.6 },
  },
  {
    craft: 'Libellule', pilot: 'Nim Sarrazel', color: 0x4fe0c0, trim: 0x31224f,
    bio: 'Dix-neuf ans, aucune cicatrice. Vire sur place, casse au premier choc.',
    speed: 0.98, turn: 1.16, boost: 1, armor: 0.7,
    build: { sled: 'dart', sledZ: 0.5, engines: [['needle', -1.6, 0.7, -10.5, 0.62, 6], ['needle', 1.6, 0.7, -10.5, 0.62, 6], ['needle', -3, 0.1, -6.4, 0.55, 5], ['needle', 3, 0.1, -6.4, 0.55, 5]] },
    voice: { pitch: 1.35, whine: 4100, whineGain: 1.2, howl: 0.35, rumble: 0.55, hiss: 1.25 },
  },
  {
    craft: 'Vieille Rancune', pilot: 'Tante Quill', color: 0xb8433f, trim: 0x4a5a50,
    bio: 'Quarante saisons, trois moteurs explosés. Surpoussée démente.',
    speed: 0.97, turn: 0.98, boost: 1.12, armor: 1.05,
    build: { sled: 'sidecar', yokes: [[0, 1]], engines: [['drum', -3, 0.6, -9, 2.4, 7], ['drum', 3.7, 1.6, -8, 1.15, 4.6], ['drum', 3.7, -0.8, -8.6, 1.15, 4.6]] },
    voice: { pitch: 0.85, whine: 1850, whineGain: 0.7, howl: 1.4, rumble: 1.25, hiss: 1.2 },
  },
  {
    craft: 'Monseigneur', pilot: 'Duc Pellarin', color: 0xf1ead8, trim: 0x6a1f4d,
    bio: "S'est acheté le meilleur châssis de Verrane. Apprend encore à le conduire.",
    speed: 1.02, turn: 1.03, boost: 0.93, armor: 0.9,
    build: { sled: 'gondola', sledZ: -1, yokes: [[0, 1]], engines: [['duct', -3.8, 0.3, -5, 1.5, 9.5], ['duct', 3.8, 0.3, -5, 1.5, 9.5]] },
    voice: { pitch: 1.08, whine: 3000, whineGain: 1.3, howl: 0.25, rumble: 0.8, hiss: 0.75 },
  },
  {
    craft: 'Point-Virgule', pilot: 'Isko Thane', color: 0x7f8cff, trim: 0x20242e,
    bio: 'Mécano autodidacte. Deux turbines qui ne se sont jamais accordées.',
    speed: 1, turn: 1.05, boost: 1.04, armor: 0.85,
    build: { sled: 'capsule', gauges: ['Haut', 'Bas'], yokes: [[0, 1]], engines: [['orb', 0, 3.5, -8.5, 1.55, 3], ['comma', 0, -0.1, -8.5, 1.45, 5]] },
    voice: { pitch: 1.15, whine: 3400, whineGain: 0.8, howl: 1, rumble: 0.8, hiss: 1.1 },
  },
  {
    craft: 'Cerf-Volant', pilot: 'Mirelle Aubois', color: 0xff9ec4, trim: 0x2d4a8a,
    bio: 'Ancienne voltigeuse. Trois micro-réacteurs sous une aile de toile.',
    speed: 0.985, turn: 1.12, boost: 1.03, armor: 0.75,
    build: { sled: 'harness', gauges: ['Voilure'], sledZ: 3.5, engines: [['kite', 0, 0.8, -8.5, 1, 4]] },
    voice: { pitch: 1.45, whine: 4700, whineGain: 0.9, howl: 0.8, rumble: 0.45, hiss: 1.4 },
  },
  {
    craft: 'Enclume', pilot: 'Sœur Octave', color: 0x6f8f4e, trim: 0xd9d2b8,
    bio: "Un seul réacteur, énorme. Elle ne double pas, elle pousse.",
    speed: 1.03, turn: 0.87, boost: 1.05, armor: 1.5,
    build: { sled: 'wedge', gauges: ['Réacteur'], sledZ: 2, engines: [['block', 0, 0.9, -8, 2.7, 6.5]] },
    voice: { pitch: 0.62, whine: 1150, whineGain: 0.5, howl: 0.7, rumble: 1.8, hiss: 0.8 },
  },
];
