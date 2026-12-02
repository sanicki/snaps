import { iconPaths, type IconName } from './icon-data.ts';

interface IconProps {
  readonly name: IconName;
  readonly class?: string;
}

/** Decorative Material Symbol. Controls carry the accessible name, not the icon. */
export function Icon({ name, class: className }: IconProps) {
  return (
    <svg
      class={className ? `icon ${className}` : 'icon'}
      viewBox="0 -960 960 960"
      aria-hidden="true"
      focusable="false"
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}
