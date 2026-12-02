import { appearancePreferences, setGamePreference } from './preferences.js?v=2.2';

export const skins = {
  classic:{ label:'DELUXE CLASSIC', font:'classic' },
  walnut:{ label:'WALNUT WOODWARD', font:'oswald' },
};
export const cardFonts = { skin:'스킨 기본값', classic:'기존 숫자 폰트', oswald:'Oswald Bold' };

export function bindAppearance({skin, font}, signal) {
  // A cached edition of the settings dialog can omit the new controls.
  if (!skin || !font) return;
  const root = document.documentElement;
  function apply() {
    const preferred = appearancePreferences();
    const active = preferred.skin;
    root.dataset.skin = active;
    root.dataset.cardFont = preferred.cardFont === 'skin' ? skins[active].font : preferred.cardFont;
    skin.value = active;
    font.value = preferred.cardFont;
  }
  skin.replaceChildren(...Object.entries(skins).map(([key,{label}])=>new Option(label,key)));
  font.replaceChildren(...Object.entries(cardFonts).map(([key,label])=>new Option(label,key)));
  for (const [name,input] of Object.entries({skin,cardFont:font})) {
    input.addEventListener('change',() => { setGamePreference(name,input.value); apply(); },{signal});
  }
  apply();
}
