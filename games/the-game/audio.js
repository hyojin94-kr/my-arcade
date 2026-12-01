import { gameAudio } from '../../shared/audio-core.js';

const notes = {
  shuffle:[[220,.08],[280,.07],[205,.11]],
  deal:[[270,.07],[385,.09]],
  select:[[500,.06]],
  place:[[350,.07],[240,.12]],
  relay:[[392,.11],[523,.13]],
  return:[[587,.11],[740,.14],[988,.2]],
  end:[[310,.09],[460,.11]],
  wrong:[[155,.11]],
  cleared:[[523,.12],[659,.13],[784,.17],[1047,.25]],
  blocked:[[330,.14],[262,.17],[196,.24]],
};
export const tableAudio = (enabled,volume) => gameAudio(enabled,notes,volume);
