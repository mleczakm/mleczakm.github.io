'use strict';
// Turns the static diagrams under "What do you want to connect?" into a small
// play-through of the real apps, in step with the written instructions. Without
// JavaScript the diagrams stay as they are. The mock-ups are decorative (their
// container is aria-hidden) and use the app's own English labels.
(() => {
  const pl = document.documentElement.lang === 'pl';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const bars = '<i class="bars"><b></b><b></b><b></b><b></b><b></b></i>';
  const boat = '<svg viewBox="6 6 52 42"><path d="M16 31v-5M24 31V17M32 31V11M40 31V21M48 31v-7" fill="none" stroke="#ffb44d" stroke-width="5.25" stroke-linecap="round"/><path d="M8 37h48l-8 9H15Z" fill="#ffb44d"/></svg>';
  const row = (text, on, tap = on) => `<p class="tgl" data-on="${on}" data-tap="${tap}"><i></i>${text}</p>`;
  const button = (text, tap, after) => `<p class="btn" data-tap="${tap}"><span class="until3">${text}</span><span class="from3">${after}</span></p>`;
  const laptop = (body, side = '') => `<div class="dev pc ${side}"><div class="scr">${body}</div><u></u></div>`;
  const phone = body => `<div class="dev ph"><div class="scr">${body}</div></div>`;
  const peer = name => `<p class="peer" data-on="2" data-tap="2">${name}<small>192.168.1.20</small></p>`;
  // A made-up pattern: it looks like a QR code but holds nothing.
  const qr = () => {
    const n = 21, eye = (x, y) => [[0, 0], [14, 0], [0, 14]].some(([a, b]) => x >= a && x < a + 7 && y >= b && y < b + 7
      && (x === a || x === a + 6 || y === b || y === b + 6 || (x > a + 1 && x < a + 5 && y > b + 1 && y < b + 5)));
    const quiet = (x, y) => (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12);
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (eye(x, y) || (!quiet(x, y) && (x * 7 + y * 13 + x * y * 3) % 5 < 2)) d += `M${x} ${y}h1v1h-1z`;
    return `<svg class="qr" viewBox="-2 -2 25 25"><path d="M-2-2h25v25h-25z" fill="#fff"/><path d="${d}" fill="#011621"/></svg>`;
  };

  const scenes = [
    { flow: 'right', html: laptop(`<h4>This computer</h4><strong>Studio</strong>${row('Others can listen to', 1)}<p class="sel">Everything this computer plays</p><div class="film">${bars}</div>`)
      + phone(`<h4>Connect to another device</h4>${peer('Studio')}${row('Listen to it on this phone', 0, 0)}${button('Connect', 3, 'Disconnect')}<div class="live"><strong>Studio</strong><small>24-bit 48 kHz</small>${bars}</div>`) },
    { flow: 'left', html: laptop(`<h4>This computer</h4><strong>Studio</strong>${row('Others can send sound here', 1)}<p class="sel">Virtual microphone for other apps</p><div class="call"><span></span><span></span><em>SoundFerry-Microphone</em>${bars}</div>`)
      + phone(`<h4>Connect to another device</h4>${peer('Studio')}${row('Send it this phone’s sound', 2, 0)}${button('Connect', 3, 'Disconnect')}<div class="live"><strong>Microphone</strong><small>24-bit 48 kHz</small>${bars}</div>`) },
    { flow: 'right', html: laptop(`<h4>This computer</h4><strong>Laptop</strong>${row('Others can listen to', 1)}<p class="sel">Everything this computer plays</p><div class="film">${bars}</div>`)
      + laptop(`<h4>Connect to another device</h4>${peer('Laptop')}${row('Listen to it on', 0, 0)}<p class="sel">Default speakers</p>${button('Connect', 3, 'Disconnect')}<div class="live">${bars}</div>`, 'second') },
    { flow: 'right', html: laptop(`<h4>This computer</h4><strong>Studio</strong>${row('Others can listen to', 1)}<p class="btn small" data-tap="1">Show QR code</p><div class="code" data-on="1">${qr()}</div>`)
      + phone(`<div class="cam">${qr()}<b></b></div><div class="web">${boat.replace('<svg', '<svg class="big"')}<strong>Studio</strong>${button('Connect', 3, 'Disconnect')}<div class="live"><small>Playing, 80 ms behind</small></div></div>`) },
  ];
  const wave = (cls, y) => `<path class="${cls}" d="M-80 ${y}q20-9 40 0${'t40 0'.repeat(26)}"/>`;
  const TIMES = [2600, 2600, 8000];

  const routes = [...document.querySelectorAll('.route')].map((route, i) => {
    const stage = route.querySelector('.diagram'), steps = [...route.querySelectorAll('li')];
    if (!scenes[i]) return null;
    stage.className = `stage flow-${scenes[i].flow}`;
    stage.innerHTML = `<svg class="sea" viewBox="0 0 900 60" preserveAspectRatio="none">${wave('w2', 14)}${wave('w1', 26)}</svg>`
      + `<div class="lane"><span>${boat}</span><span>${boat}</span></div>${scenes[i].html}`;
    route.classList.add('played');
    const show = n => { stage.dataset.step = n; steps.forEach((s, k) => s.classList.toggle('now', k === n - 1)); };
    return { route, show };
  }).filter(Boolean);
  if (!routes.length) return;

  let active = 0, step = 3, timer, paused = still.matches, visible = false;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'pause';
  document.querySelector('.routes').append(toggle);

  const label = () => { toggle.textContent = paused ? (pl ? 'Odtwórz pokaz' : 'Play demo') : (pl ? 'Zatrzymaj pokaz' : 'Pause demo'); };
  function run() {
    clearTimeout(timer);
    document.querySelector('.routes').classList.toggle('still', paused || !visible);
    if (paused || !visible) return;
    timer = setTimeout(() => { step = step % 3 + 1; routes[active].show(step); run(); }, TIMES[step - 1]);
  }
  function restart() { step = paused ? 3 : 1; routes[active].show(step); run(); }

  toggle.onclick = () => { paused = !paused; label(); if (!paused && step === 3) restart(); else run(); };
  document.querySelectorAll('.switch input').forEach((r, i) => r.addEventListener('change', () => { active = i; restart(); }));
  active = Math.max(0, [...document.querySelectorAll('.switch input')].findIndex(r => r.checked));
  still.addEventListener('change', () => { paused = still.matches; label(); restart(); });
  routes.forEach(r => r.show(3));
  label();
  new IntersectionObserver(([e]) => {
    const was = visible;
    visible = e.isIntersecting;
    if (visible && !was) restart(); else run();
  }, { threshold: 0.35 }).observe(document.querySelector('.routes'));
})();
