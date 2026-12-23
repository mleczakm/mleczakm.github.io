const form = document.querySelector('form');
const input = form.querySelector('input');
const error = document.querySelector('#blad');
const dialog = document.querySelector('#instrukcja');
const account = document.querySelector('#konto');
const closeButton = dialog.querySelector('.close');

// Without a native dialog, the links remain visible as an ordinary section.
if (typeof dialog.showModal === 'function') {
  dialog.removeAttribute('open');
  closeButton.hidden = false;
  form.hidden = false;

  function showInstructions(email = '') {
    account.textContent = email ? ' (' + email + ')' : '';
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function resetError() {
    input.removeAttribute('aria-invalid');
    error.textContent = '';
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const email = input.value.trim();
    if (email && (!input.validity.valid || !/^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[a-z0-9._-]+)?@gmail\.com$/i.test(email))) {
      input.setAttribute('aria-invalid', 'true');
      error.textContent = 'Wpisz poprawny adres @gmail.com lub zostaw pole puste, jeśli używasz innego konta Google.';
      input.focus();
      return;
    }
    resetError();
    showInstructions(email);
  });

  input.addEventListener('input', resetError);
  document.querySelectorAll('[data-open]').forEach(link => {
    link.addEventListener('click', event => {
      event.preventDefault();
      showInstructions();
    });
  });
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    account.textContent = '';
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
