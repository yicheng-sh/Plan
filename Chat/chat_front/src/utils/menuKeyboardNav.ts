/**
 * WAI-ARIA keyboard navigation helper for custom frosted-glass context menus.
 * Supports ArrowDown, ArrowUp, Home, End, Escape, and Tab dismissal.
 */
export function getFocusableMenuItems(container: HTMLElement | null): HTMLButtonElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
  );
}

export function focusMenuContainer(container: HTMLElement | null): void {
  if (!container) return;
  container.focus({ preventScroll: true });
}

export function handleContextMenuKeydown(
  event: KeyboardEvent,
  container: HTMLElement | null,
  onClose: () => void
): void {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    onClose();
    return;
  }

  const items = getFocusableMenuItems(container);
  if (items.length === 0) return;

  const active = document.activeElement as HTMLButtonElement | null;
  const currentIdx = active ? items.indexOf(active) : -1;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
    items[nextIdx]?.focus({ preventScroll: true });
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    const prevIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
    items[prevIdx]?.focus({ preventScroll: true });
  } else if (event.key === 'Home') {
    event.preventDefault();
    items[0]?.focus({ preventScroll: true });
  } else if (event.key === 'End') {
    event.preventDefault();
    items[items.length - 1]?.focus({ preventScroll: true });
  }
}
