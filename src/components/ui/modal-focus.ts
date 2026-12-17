// The browser handles tabs between controls. Intervene at the edges and when
// focus starts on the dialog itself (or a control has just been removed).
export function modalTabTarget<T>(controls: T[], active: T | null, backwards: boolean, dialog: T): T | null {
  if (!controls.length) return dialog;
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (active === null || !controls.includes(active)) return backwards ? last : first;
  if (backwards && active === first) return last;
  if (!backwards && active === last) return first;
  return null;
}
