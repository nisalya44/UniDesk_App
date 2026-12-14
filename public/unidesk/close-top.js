// The window's ✕ button closes whatever is open on top of the app before it closes UniDesk.
// A minimised (mini) player is left alone, so background music is not stopped by ✕.
export function closeTop(doc) {
  // PDF and image viewers share the top layer; the one added last is in front.
  const viewer = [...doc.querySelectorAll('.pv, .iv')].pop();
  const button = viewer
    // The window's ✕ closes the whole viewer with all its tabs; a tab's own × closes just that tab.
    ? viewer.querySelector('[data-a="close"]')
    : doc.querySelector('#modalRoot [data-close-modal]') || doc.querySelector('.xp:not(.mini) .xp-close');
  button?.click();
  return !!button;
}
