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

// Hero video cinema mode (like YouTube theater): click the video or its
// expand button to stretch it across the page while the rest dims;
// the button becomes a pink X, Esc or a click outside the video exits.
const heroVideo = document.querySelector('.banner video');
if (heroVideo) {
  const heroSection = document.querySelector('.hero');
  const expandButton = document.querySelector('.video-expand');

  function setCinema(on) {
    document.body.classList.toggle('cinema', on);
    heroVideo.controls = on;
    if (expandButton) {
      expandButton.setAttribute('aria-pressed', String(on));
      const label = on ? expandButton.dataset.closeLabel : expandButton.dataset.expandLabel;
      if (label) {
        expandButton.setAttribute('aria-label', label);
        expandButton.title = label;
      }
    }
  }

  function toggleCinema() {
    setCinema(!document.body.classList.contains('cinema'));
  }

  expandButton?.addEventListener('click', toggleCinema);
  // in cinema mode the video has controls, so only expand on click while small
  heroVideo.addEventListener('click', () => {
    if (!document.body.classList.contains('cinema')) toggleCinema();
  });
  heroSection?.addEventListener('click', (event) => {
    if (document.body.classList.contains('cinema') && !event.target.closest('.banner')) {
      setCinema(false);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('cinema')) {
      setCinema(false);
      expandButton?.focus();
    }
  });

  // respect reduced-motion: leave the poster frame instead of autoplaying
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) heroVideo.pause();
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
