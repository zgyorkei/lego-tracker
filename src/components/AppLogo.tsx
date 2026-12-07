/**
 * Glim the Ghost, the app's logo: the same artwork as the installed app's
 * icon (public/icons, baked by docs/design/logo-minifigs/make_icons.py), so the
 * header, the sign-in card, the favicon and the app tile all show one picture.
 * The files are a rounded tile with transparent corners, so no chip is drawn
 * around it. Both sizes are offered (`srcSet`) and the browser takes the
 * smaller one unless the screen needs the larger, which keeps it crisp on a
 * high-DPI display. Decorative: the name is written next to it where it fits.
 */
export const AppLogo = ({ size = 40, className = '' }: { size?: number; className?: string }) => (
  <img
    src="/icons/icon-192.png"
    srcSet="/icons/icon-192.png 192w, /icons/icon-512.png 512w"
    sizes={`${size}px`}
    width={size}
    height={size}
    alt=""
    draggable={false}
    className={`select-none ${className}`}
  />
);
