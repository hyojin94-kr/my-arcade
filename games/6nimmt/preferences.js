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

export function cinematicPreferences() {
  const {quality,uiVolume,cardVolume,fxVolume} = readStorage(key);
  const volume = (value,fallback) => Number.isInteger(value) && value>=0 && value<=100 ? value : fallback;
  return {
    quality: ['low','high','ultra'].includes(quality) ? quality : 'high',
    ui: volume(uiVolume,75),
    card: volume(cardVolume,85),
    fx: volume(fxVolume,85),
  };
}

export function appearancePreferences() {
  const {skin,cardFont} = readStorage(key);
  return {
    skin: skin === 'walnut' ? 'walnut' : 'classic',
    cardFont: ['classic','oswald'].includes(cardFont) ? cardFont : 'skin',
  };
}

export function setGamePreference(name, value) {
  writeStorage(key,{ ...readStorage(key), ...gamePreferences(), [name]:value });
  if (name==='speed' || name==='prediction') {
    // Keep the previous release able to read choices made before a rollback.
    writeStorage(legacyKey,{ ...readStorage(legacyKey), [name]:value });
  }
}
