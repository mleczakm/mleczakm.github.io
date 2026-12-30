'use strict';
// @name@ in the browser. The connection goes straight to the computer over
// WebRTC. The link in the QR code holds everything the handshake needs: the
// address, the computer's certificate fingerprint, and a secret token.
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MOBILE = IOS || /Android/.test(navigator.userAgent);

// ---- Saved computers ----

// AudioAhoy continues the original browser installation. Keep GrajTam separate.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('@slug@-' + k) ?? ('@slug@' === 'audioahoy' ? localStorage.getItem('sf-' + k) : null)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('@slug@-' + k, JSON.stringify(v)); } catch { /* private mode: lasts for this visit */ } },
};
// A saved choice wins over the language suggested by the computer's QR.
const languages = @languages@;
const supported = code => typeof code === 'string' && Object.prototype.hasOwnProperty.call(languages, code);
const choice = $('language');
for (const [code, messages] of Object.entries(languages)) {
  choice.add(new Option(messages.name, code));
}
let MSG;
function applyLanguage(code) {
  MSG = languages[code];
  document.documentElement.lang = choice.value = code;
  document.querySelectorAll('[data-t]').forEach(e => { e.textContent = MSG[e.dataset.t]; });
}
applyLanguage([store.get('language', null), params.get('lang'), '@lang@'].find(supported));
choice.onchange = () => {
  store.set('language', choice.value);
  applyLanguage(choice.value);
  if (told) say(told, true);
  render();
};

let devices = store.get('devices', []);
let current = devices[0];

function readLink(text) {
  const m = /#?(\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}),([0-9a-f]{64}),([A-Za-z0-9]{22,64})$/.exec(text.trim());
  return m && { address: m[1], print: m[2], token: m[3], name: '' };
}

function remember(d) {
  const known = devices.find(x => x.print === d.print);
  if (known) Object.assign(known, { ...d, name: d.name || known.name });
  const it = known || d;
  devices = [it, ...devices.filter(x => x !== it)];
  current = it;
  store.set('devices', devices);
}

function openLink(text) {
  const d = readLink(text);
  if (!d) return false;
  stop();
  remember(d);
  render();
  return true;
}

// ---- Connection ----

let ctx, player, gain, micStream, micNode, link, wanted = false, retry = 0, retryTimer, told = '', stats = {};

/** The answer the computer would give, written on its behalf. */
function answerFor(d, mid) {
  // The latest address first, then others it has used: Wi-Fi, cable, dock...
  const places = [...new Set([d.address, ...(d.at || [])])].slice(0, 8);
  return ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=ice-lite', `a=group:BUNDLE ${mid}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', `a=mid:${mid}`,
    'a=ice-ufrag:soundferry', `a=ice-pwd:${d.token}`,
    `a=fingerprint:sha-256 ${d.print.toUpperCase().match(/../g).join(':')}`, 'a=setup:passive',
    'a=sctp-port:5000', 'a=max-message-size:65536',
    ...places.map((a, i) => `a=candidate:${i + 1} 1 udp ${2130706431 - i * 256} ${a.replace(':', ' ')} typ host`), 'a=end-of-candidates', ''].join('\r\n');
}

async function openSound() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('/aplikacje/@slug@/app/audio-worklet.js');
    gain = ctx.createGain();
    gain.gain.value = +$('volume').value;
    if (MOBILE) {
      // Phones keep a media element playing with the screen off.
      const dest = ctx.createMediaStreamDestination();
      gain.connect(dest);
      $('out').srcObject = dest.stream;
    } else gain.connect(ctx.destination);
  }
  if (navigator.audioSession) navigator.audioSession.type = $('talk').checked ? 'play-and-record' : 'playback';
  await ctx.resume();
  if (MOBILE) await $('out').play().catch(() => {});
}

async function openMic(frame, channel) {
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: $('listen').checked, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } },
  });
  micNode = new AudioWorkletNode(ctx, 'sf-mic', { numberOfOutputs: 1, processorOptions: { frame } });
  micNode.port.onmessage = ({ data }) => {
    if (channel.readyState === 'open' && channel.bufferedAmount < 65536) channel.send(data.packet);
    if (!$('listen').checked) meter(data.peak);
  };
  ctx.createMediaStreamSource(micStream).connect(micNode);
  micNode.connect(gain); // silent, but keeps the node running
}

function closeLink() {
  if (!link) return;
  const l = link;
  link = null;
  clearInterval(l.timer);
  try { l.control.send('{"t":"bye"}'); } catch { /* already closed */ }
  setTimeout(() => l.pc.close(), 100);
  player?.disconnect(); player = null;
  micNode?.disconnect(); micNode = null;
  micStream?.getTracks().forEach(t => t.stop()); micStream = null;
  stats = {};
  meter(0);
}

/** Opens a channel to one computer without starting any sound. */
function dial(d, onopen) {
  const pc = new RTCPeerConnection();
  const control = pc.createDataChannel('control', { negotiated: true, id: 1 });
  const audio = pc.createDataChannel('audio', { negotiated: true, id: 2, ordered: false, maxPacketLifeTime: 200 });
  audio.binaryType = 'arraybuffer';
  const l = { d, pc, control, audio, live: false, heard: performance.now() };
  control.onopen = () => onopen(l);
  pc.createOffer().then(async offer => {
    await pc.setLocalDescription(offer);
    await pc.setRemoteDescription({ type: 'answer', sdp: answerFor(d, /a=mid:(\S+)/.exec(offer.sdp)[1]) });
  }).catch(() => {});
  return l;
}

const refused = new Map(); // computers that are on but not sharing, and since when
let round = 0;

/**
 * Finds a computer to play from. The first time, only the chosen one will do.
 * After losing it, others used before are tried too, but it always goes first:
 * another one is used only if the current one stays silent for a moment longer.
 */
function connect() {
  closeLink();
  clearTimeout(retryTimer);
  const mine = ++round;
  const free = devices.filter(d => d === current || !(performance.now() - refused.get(d) < 60000));
  const calls = (retry ? free : [current]).map(d => dial(d, answered));
  let done = false, reserve;
  const finish = l => {
    if (done) return;
    done = true;
    calls.filter(c => c !== l).forEach(c => c.pc.close());
    if (mine !== round || !wanted) l?.pc.close();
    else if (l) adopt(l);
    else missed();
  };
  function answered(l) {
    if (l.d === current) finish(l);
    else if (!reserve) { reserve = l; setTimeout(() => finish(reserve), 2000); }
  }
  setTimeout(() => { if (!reserve) finish(); }, retry ? 4000 : 6000);
}

/** Starts the sound over a channel that is open. */
function adopt(l) {
  link = l;
  const { d, pc, control, audio } = l;
  l.heard = performance.now();
  l.timer = setInterval(() => {
    if (performance.now() - l.heard > 4000) return lose(l);
    if (control.readyState === 'open') control.send(JSON.stringify({ t: 'ping', n: Math.round(performance.now()) }));
  }, 1000);
  pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) lose(l); };
  control.onmessage = async ({ data }) => {
    l.heard = performance.now();
    const m = JSON.parse(data);
    if (link !== l) return;
    if (m.t === 'bye') lose(l);
    if (m.t === 'pong' && m.at) {
      const at = [...new Set([...m.at, d.address, ...(d.at || [])])].slice(0, 8);
      if (String(at) !== String(d.at)) { d.at = at; store.set('devices', devices); }
    }
    if (m.t === 'error') {
      if (retry && devices.length > 1) { refused.set(d, performance.now()); return lose(l); }
      stop();
      say(m.code, true);
    }
    if (m.t === 'ok') {
      l.live = true;
      retry = 0;
      d.name = m.name;
      remember(d);
      player = new AudioWorkletNode(ctx, 'sf-player', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { frame: m.frame, mode: mode() } });
      player.port.onmessage = ({ data }) => { stats = data; if ($('listen').checked) meter(data.peak); };
      player.connect(gain);
      if ($('talk').checked) await openMic(m.frame, audio).catch(() => { stop(); say('mic', true); });
      mediaSession();
      render();
    }
  };
  audio.onmessage = ({ data }) => { l.heard = performance.now(); player?.port.postMessage(data, [data]); };
  control.send(JSON.stringify({ t: 'start', name: deviceName(), listen: $('listen').checked, talk: $('talk').checked }));
}

function missed() {
  if (!retry) { stop(); return say('noanswer', true); }
  again();
}

function lose(l) {
  if (link !== l) return;
  closeLink();
  if (wanted) again();
}

/** Once connected, keeps trying for as long as it takes. */
function again() {
  retry++;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, retry < 15 ? 300 : 5000);
  render();
}

async function start() {
  told = '';
  if (!$('listen').checked && !$('talk').checked) return say('nothing', true);
  if (!window.RTCPeerConnection || !window.AudioWorkletNode) return say('old', true);
  wanted = true;
  retry = 0;
  render();
  try { await openSound(); } catch { stop(); return say('old', true); }
  if (wanted) connect();
}

function stop() {
  wanted = false;
  round++;
  clearTimeout(retryTimer);
  closeLink();
  $('out').pause();
  ctx?.suspend();
  if (navigator.mediaSession) navigator.mediaSession.playbackState = 'none';
  render();
}

/** Back on Wi-Fi, or back in front: don't wait for the next scheduled try. */
function hurry() {
  if (!wanted) return;
  ctx?.resume();
  if (!link && retry) { retry = 1; connect(); }
}
addEventListener('online', hurry);
document.addEventListener('visibilitychange', () => { if (!document.hidden) hurry(); });

function deviceName() {
  const ua = navigator.userAgent;
  const what = /iPhone/.test(ua) ? 'iPhone' : IOS ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Linux';
  return `${what} (${MSG.browser})`;
}

function mediaSession() {
  if (!navigator.mediaSession) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: current.name || '@name@', artist: '@name@', artwork: [{ src: '/aplikacje/@slug@/icon-512.png', sizes: '512x512', type: 'image/png' }] });
  navigator.mediaSession.playbackState = 'playing';
  for (const a of ['pause', 'stop']) try { navigator.mediaSession.setActionHandler(a, stop); } catch { /* not supported */ }
  try { navigator.mediaSession.setActionHandler('play', start); } catch { /* not supported */ }
}

// ---- Screen ----

const mode = () => document.querySelector('[name=mode]:checked').value;
const bars = [...document.querySelectorAll('#bars path')];
const SHAPE = [0.45, 0.8, 1, 0.7, 0.5];
let shown = 0, peak = 0;

function meter(p) { peak = Math.max(peak * 0.8, p); }
(function draw() {
  // Bars rise quickly, fall slowly and use a loudness scale.
  const v = Math.max(0, Math.min(1, (20 * Math.log10(peak + 1e-6) + 50) / 50));
  shown += (v - shown) * (v > shown ? 0.4 : 0.12);
  peak *= 0.97;
  const t = performance.now() / 160;
  bars.forEach((b, i) => {
    const h = 8 + shown * SHAPE[i] * 30 * (0.82 + 0.18 * Math.sin(t + i * 1.9));
    b.setAttribute('d', `M${112 + i * 24} 156v${-h.toFixed(1)}`);
  });
  requestAnimationFrame(draw);
})();

function say(key, bad) {
  told = key;
  $('status').textContent = Object.prototype.hasOwnProperty.call(MSG, key) ? MSG[key] : key;
  $('status').className = bad ? 'bad' : '';
}

function render() {
  $('welcome').hidden = !!current;
  $('player').hidden = !current;
  if (!current) return;
  $('name').textContent = current.name || MSG.computer;
  $('go').textContent = wanted ? MSG.disconnect : MSG.connect;
  $('go').classList.toggle('on', wanted);
  for (const i of ['listen', 'talk', 'address']) $(i).disabled = wanted;
  if (document.activeElement !== $('address')) $('address').value = current.address.replace(/:48801$/, '');
  $('others').replaceChildren(...devices.slice(1).map(d => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quiet';
    b.textContent = d.name || d.address;
    b.onclick = () => { stop(); remember(d); render(); };
    return b;
  }));
  if (told) return;
  const live = link?.live;
  const text = !wanted ? MSG.ready : !live ? (retry ? MSG.retry : MSG.connecting)
    : !$('listen').checked ? MSG.speaking : !stats.playing ? MSG.waiting
    : shown < 0.02 ? MSG.silent : MSG.playing.replace('{ms}', Math.round(stats.ms / 10) * 10);
  if ($('status').textContent !== text) { $('status').textContent = text; $('status').className = ''; }
}
setInterval(render, 1000);

$('go').onclick = () => { if (wanted) { told = ''; stop(); } else start(); };
$('paste').oninput = e => { const ok = openLink(e.target.value); $('badlink').hidden = ok || !e.target.value; if (ok) e.target.value = ''; };
$('volume').oninput = e => { if (gain) gain.gain.value = +e.target.value; store.set('volume', +e.target.value); };
$('volume').value = store.get('volume', 1);
document.querySelectorAll('[name=mode]').forEach(r => {
  r.checked = r.value === store.get('mode', 'balanced');
  r.onchange = () => { store.set('mode', r.value); player?.port.postMessage({ mode: r.value }); };
});
$('listen').onchange = $('talk').onchange = () => { told = ''; render(); };
$('address').onchange = e => {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(:\d{1,5})?$/.exec(e.target.value.trim());
  if (m) { current.address = m[1] + (m[2] || ':48801'); store.set('devices', devices); }
  render();
};
$('forget').onclick = () => { stop(); devices.shift(); current = devices[0]; store.set('devices', devices); told = ''; render(); };

if (location.hash.length > 1 && openLink(location.hash)) {
  if (IOS && !navigator.standalone) {
    // A home-screen app on iOS starts with empty storage, so the link has to
    // stay in the address it saves, and the manifest must not override it.
    $('manifest').remove();
  } else {
    history.replaceState(null, '', location.pathname + location.search); // keep the token out of history
  }
}
addEventListener('hashchange', () => openLink(location.hash));

let installer;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; $('install').hidden = false; });
$('install').onclick = async () => { $('install').hidden = true; await installer?.prompt(); };
if (IOS && !navigator.standalone && current) $('ios').hidden = false;
navigator.serviceWorker?.register('/aplikacje/@slug@/app/sw.js').catch(() => {});
render();
