import { gamePreferenceKey, readStorage, writeStorage } from '../../shared/player-preferences.js';

const key = gamePreferenceKey('6nimmt');
const legacyKey = 'my-arcade-player-preferences';

export function gamePreferences() {
  const { speed, prediction } = { ...readStorage(legacyKey), ...readStorage(key) };
  return {
    speed: [650,1500,2400].includes(speed) ? speed : 1500,
    prediction: typeof prediction === 'boolean' ? prediction : true,
  };
}

export function setGamePreference(name, value) {
  writeStorage(key,{ ...gamePreferences(), [name]:value });
  // Keep the previous release able to read choices made before a rollback.
  writeStorage(legacyKey,{ ...readStorage(legacyKey), [name]:value });
}
