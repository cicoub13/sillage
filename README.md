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
- `src/pipeline.js` : chaîne de rendu (G-buffer, occlusion, reflets, brume, anticrénelage temporel, flou de mouvement, halo, exposition, étalonnage)
- `src/gbuffer.js` : ce que tous les matériaux partagent (écriture du G-buffer, ombres lointaines, lumière ambiante, vélocité)
- `src/sky.js`, `src/surfaces.js` : panorama HDR et matières (normales, rugosité), calculés au démarrage
- `src/world.js`, `src/craft.js`, `src/main.js`, `src/hud.js` : rendu et interface
