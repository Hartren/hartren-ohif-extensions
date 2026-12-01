/**
 * OHIF's tool button uses isActive / data-active for the pressed look, but does not set
 * aria-pressed. Keep the Assistant toolbar button in step with the widget's visibility.
 */
export const ASSISTANT_TOOLBAR_BUTTON_ID = 'Assistant';

export function syncAssistantToolbarButton(visible: boolean): void {
  if (typeof document === 'undefined') return;
  const pressed = visible ? 'true' : 'false';
  const roots = document.querySelectorAll(
    `[data-cy="${ASSISTANT_TOOLBAR_BUTTON_ID}"], [data-tool="${ASSISTANT_TOOLBAR_BUTTON_ID}"]`
  );
  roots.forEach((root) => {
    root.setAttribute('aria-pressed', pressed);
    const button = root.tagName === 'BUTTON' ? root : root.querySelector('button');
    if (button) {
      button.setAttribute('aria-pressed', pressed);
    }
  });
}
