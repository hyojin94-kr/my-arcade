// Compatibility for scripts cached before the Arcade Core release.
import { gamesFor } from './game-catalog.js';
const labels = { single:'싱글', local:'로컬', online:'온라인' };
export const games = gamesFor().map(game => ({
  ...game, modes:Object.keys(labels).filter(mode => game.modes[mode]).map(mode => labels[mode]),
}));
export const getGame = id => games.find(game => game.id === id);
