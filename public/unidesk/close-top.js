// The window's ✕ button closes whatever is open on top of the app before it closes UniDesk.
// A minimised (mini) player is left alone, so background music is not stopped by ✕.
export function closeTop(doc) {
  // PDF and image viewers share the top layer; the one added last is in front.
  const viewer = [...doc.querySelectorAll('.pv, .iv')].pop();
  const button = viewer
    // With several PDFs in tabs, only the active tab is closed.
    ? viewer.querySelector('.pv-tabs button.on + button') || viewer.querySelector('[data-a="close"]')
    : doc.querySelector('#modalRoot [data-close-modal]') || doc.querySelector('.xp:not(.mini) .xp-close');
  button?.click();
  return !!button;
}
