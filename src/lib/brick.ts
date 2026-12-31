import css from '../../docs/brick-tokens.css?raw';

// Static assets and the always-dark WebGL heroes use the default palette.
export const darkColors = Object.fromEntries(
  Array.from(css.split('[data-olive-theme="day"],')[0].matchAll(/--([\w-]+): (#[\da-f]{6});/gi),
    ([, name, value]) => [name, value]),
);
export const sceneColors = Object.entries(darkColors)
  .map(([name, value]) => `--${name}:${value}`).join(';');

export const printColors = css.split('[data-olive-theme="day"],')[1].split('}')[0].split('{')[1];
