// Compatibility for Six Nimmt scripts cached before the Arcade Core release.
import { bindPreference as bind, preferences as shared, setPreference as setShared } from './player-preferences.js';
import { gamePreferences, setGamePreference } from '../games/6nimmt/preferences.js';

export { bindLayout, layouts, layoutFor } from './player-preferences.js';
export const defaults = { layout:'auto', sound:true, speed:1500, prediction:true, reactions:true };
export const preferences = () => ({ ...shared(), ...gamePreferences() });
export function setPreference(name,value) {
  if (name === 'speed' || name === 'prediction') setGamePreference(name,value);
  else setShared(name,value);
}
export const bindPreference = (id,name,onChange) => bind(id,name,onChange,{ read:preferences, write:setPreference });
