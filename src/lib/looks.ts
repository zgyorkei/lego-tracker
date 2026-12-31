/**
 * The app's colour looks (the palette that used to be the round button at the bottom right, now the Looks card in
 * Settings, LT.PHONE.SETTINGS.MAKE). Not a LEGO theme: a set's theme is `LegoSet.theme`. The id is what
 * `html[data-theme]` carries (src/index.css) and what `brickTrackerTheme` keeps on the device; 'classic' is no
 * attribute at all.
 */
export interface Look {
  id: string;
  name: string;
}

export const LOOKS: readonly Look[] = [
  { id: 'classic', name: 'Classic Space' },
  { id: 'batman', name: 'Batman' },
  { id: 'star-wars', name: 'Star Wars' },
  { id: 'ninjago', name: 'Ninjago' },
  { id: 'hidden-side', name: 'Hidden Side' },
  { id: 'bionicle', name: 'Bionicle' },
  { id: 'technic', name: 'Technic' },
  { id: 'friends', name: 'Friends' },
  { id: 'castle', name: 'Castle/City' },
];
