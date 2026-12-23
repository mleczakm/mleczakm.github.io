const dialog = document.querySelector('#instrukcja');
const closeButton = dialog.querySelector('.close');

// Without a native dialog, the links remain visible as an ordinary section.
if (typeof dialog.showModal === 'function') {
  dialog.removeAttribute('open');
  closeButton.hidden = false;

  function showInstructions() {
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  document.querySelectorAll('[data-open]').forEach(link => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      showInstructions();
    });
  });
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  if (location.hash === '#instrukcja') showInstructions();
}

const preview = document.querySelector('#powiekszenie');
if (typeof preview.showModal === 'function') {
  const fullImage = preview.querySelector('img');
  document.querySelectorAll('.gallery a').forEach(link => {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      fullImage.src = link.href;
      fullImage.alt = link.querySelector('img').alt;
      preview.showModal();
    });
  });
  preview.addEventListener('click', () => preview.close());
}
