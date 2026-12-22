# Sillage

Course d'attelages antigravité à la 3e personne, dans le navigateur. Univers original ; Three.js et Web Audio, aucun asset externe.

```bash
npm install
npm run dev    # jeu
npm test       # tracé, physique et course complète simulée
```

- `src/track.js` : tracé, zones, obstacles
- `src/race.js` : physique, IA, règles (sans DOM, testable dans Node)
- `src/audio.js` : tout le son, synthétisé en temps réel
- `src/pilots.js` : statistiques et signature sonore de chaque attelage
- `src/world.js`, `src/craft.js`, `src/main.js`, `src/hud.js` : rendu et interface
