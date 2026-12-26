export function canMarkConversationAsRead(isPrivacyLocked: boolean): boolean {
  if (isPrivacyLocked) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return false;
  }
  return true;
}
