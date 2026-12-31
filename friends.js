'use strict';

// Playing one game across several phones. The phone that creates the game is
// the host: it plays the music and runs the game exactly as it does for one
// phone (app.js), then shares each change. The other phones show what the host
// shares and send back their player's answers. `room` is declared in app.js and
// is null when playing on one phone.

const ROOM_KEY = 'back-track-friends:room';
const ROOM_HOURS = 12; // how long to offer going back to a game
// No vowels, so codes can't spell anything.
const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
// Songs are shared by their place in the list, so every phone needs the same list.
const SONG_LIST = `${SONGS.length}:${SONGS[SONGS.length - 1][3]}`;

const fr = {
  whereSwitch: $('#whereSwitch'),
  localPlayers: $('#localPlayers'),
  joinPanel: $('#joinPanel'),
  createBox: $('#createBox'),
  myName: $('#myName'),
  createBtn: $('#createBtn'),
  joinForm: $('#joinForm'),
  joinCode: $('#joinCode'),
  rejoinBtn: $('#rejoinBtn'),
  status: $('#friendsStatus'),
  lobby: $('#lobby'),
  lobbyCode: $('#lobbyCode'),
  qr: $('#qr'),
  shareBtn: $('#shareBtn'),
  lobbyPlayers: $('#lobbyPlayers'),
  lobbyNote: $('#lobbyNote'),
  leaveBtn: $('#leaveBtn'),
  gameCard: $('#gameCard'),
  yearsCard: $('#yearsCard'),
  soundBtns: $$('.sound-btn'),
  roomNote: $('#roomNote'),
  offline: $('#offline'),
};

let net = null;

// ---- Creating, joining and leaving ----

const savedRoom = () => {
  try {
    const r = JSON.parse(localStorage.getItem(ROOM_KEY));
    return r && Date.now() - r.at < ROOM_HOURS * 3600000 ? r : null;
  } catch { return null; }
};
const forgetRoom = () => { try { localStorage.removeItem(ROOM_KEY); } catch { /* storage unavailable */ } };
function rememberRoom() {
  try {
    localStorage.setItem(ROOM_KEY, JSON.stringify({ code: room.code, name: room.name, sound: room.sound, at: Date.now() }));
  } catch { /* storage unavailable: just no going back after closing the app */ }
}

let busy = false;
// Runs one step at a time, showing what's happening and anything that goes wrong.
async function attempt(message, step) {
  if (busy) return;
  busy = true;
  fr.status.textContent = message;
  renderSetup();
  try {
    if (!net) net = await import('./net.js');
    await step(await net.connect());
    fr.status.textContent = '';
  } catch (e) {
    if (!e.friendly) console.error(e);
    fr.status.textContent = e.friendly || 'Couldn\'t reach the game. Check your connection and try again.';
  }
  busy = false;
  renderSetup();
}
const friendly = (message) => Object.assign(new Error(message), { friendly: message });
const denied = (e) => /permission.denied/i.test(`${e.code} ${e.message}`);

function myName() {
  const name = fr.myName.value.trim();
  if (!name) {
    fr.status.textContent = 'Type your name first.';
    fr.myName.focus();
    return '';
  }
  state.settings.myName = name;
  save();
  return name;
}

function enter(code, uid, name, host) {
  const saved = savedRoom();
  room = {
    code, uid, name, host, players: [], hostName: '', draft: null, sent: 0, last: '', screen: '', stop: [],
    // Whether this phone plays the music too, and the clip it's playing.
    sound: !host && !!saved && saved.code === code && !!saved.sound,
    clip: '',
  };
  rememberRoom();
  if (!host) state = { ...state, game: null };
  room.stop.push(net.watch(code, onRoom, () => closeRoom('Lost the game. Join again with its code.')));
  // It starts out unconnected for a moment, so only mention it if it lasts.
  let wait;
  room.stop.push(net.watchConnection((on) => {
    clearTimeout(wait);
    if (on) fr.offline.hidden = true;
    else wait = setTimeout(() => { fr.offline.hidden = !room; }, 3000);
  }));
  keepAwake();
}

fr.createBtn.addEventListener('click', () => {
  const name = myName();
  if (!name) return;
  attempt('Creating your game…', async (uid) => {
    for (let tries = 0; tries < 5; tries++) {
      const code = Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('');
      try {
        await net.create(code, uid, name);
        state.game = null;
        enter(code, uid, name, true);
        save();
        return;
      } catch (e) {
        if (!denied(e)) throw e; // otherwise that code is taken: try another
      }
    }
    throw friendly('Couldn\'t create a game just now. Try again in a minute.');
  });
});

fr.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = fr.joinCode.value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { fr.status.textContent = 'Enter the 4-letter code from your friend\'s phone.'; return; }
  const name = myName();
  if (name) goTo(code, name);
});

function goTo(code, name) {
  attempt(`Joining ${code}…`, async (uid) => {
    const found = await net.read(code);
    if (!found) {
      forgetRoom();
      history.replaceState(null, '', location.pathname);
      throw friendly(`There's no game called ${code}. Check the code.`);
    }
    const host = found.host === uid;
    if (!host && !(found.players && found.players[uid])) await net.join(code, uid, name);
    // The host's phone keeps the full game; without it, start again from the lobby.
    if (host && !(state.game && state.game.room === code)) state.game = null;
    enter(code, uid, name, host);
    if (host) {
      save();
      if (state.game && !state.game.over) {
        room.screen = 'play';
        show(els.playScreen);
        renderPlay();
        autoplay = state.game.phase === 'guess';
        loadCurrentSong();
      }
    }
    history.replaceState(null, '', location.pathname);
  });
}

fr.rejoinBtn.addEventListener('click', () => {
  const r = savedRoom();
  if (!r) { renderSetup(); return; }
  unlockAudio(); // in case this is the host's phone, which will play the music
  goTo(r.code, r.name);
});

// Leaves the game on this phone. The host leaving ends it for everyone.
function leaveRoom() {
  const { code, uid, host } = room;
  closeRoom(''); // first, so this phone isn't told about its own leaving
  (host ? net.end(code) : net.leave(code, uid)).catch(() => {});
}

function closeRoom(message) {
  if (!room) return;
  room.stop.forEach((stop) => stop());
  clearTimeout(room.check);
  const wasHost = room.host;
  room = null;
  forgetRoom();
  fr.offline.hidden = true;
  stopAudio();
  state = loadState();
  if (wasHost) state.game = null;
  save();
  fr.status.textContent = message;
  renderSetup();
  show(els.setupScreen);
}

fr.leaveBtn.addEventListener('click', () => els.confirmDialog.showModal());

fr.shareBtn.addEventListener('click', () => {
  const url = joinLink();
  const share = { title: 'Back Track with friends', text: `Join my Back Track game: ${room.code}`, url };
  if (navigator.share) navigator.share(share).catch(() => {});
  else {
    navigator.clipboard.writeText(url)
      .then(() => { fr.shareBtn.textContent = 'Link copied'; setTimeout(() => { fr.shareBtn.textContent = 'Share link'; }, 2000); })
      .catch(() => {});
  }
});

const joinLink = () => `${location.origin}${location.pathname}?join=${room.code}`;

// ---- What the host shares ----

let publishing = 0;
// Several changes often come together, so share them once.
function publishSoon() {
  clearTimeout(publishing);
  publishing = setTimeout(() => {
    if (!room || !room.host) return;
    const text = state.game ? JSON.stringify(sharedGame(state.game)) : null;
    if (text === room.last) return;
    room.last = text;
    net.publish(room.code, text).catch((e) => { console.error(e); if (room) room.last = ''; });
  }, 40);
}

// The game as the other phones may see it: nothing about the mystery song or
// anyone's guess until the reveal. The one exception is the address of its clip,
// which doesn't name it, for phones that play the music too.
function sharedGame(game) {
  const { deck, slot, guesses, current, room: code, ...rest } = game;
  const revealed = game.phase === 'reveal';
  const shown = game.players.flatMap((p) => [...p.cards, ...p.wrong, ...p.scored]);
  if (revealed) shown.push(current);
  const art = {};
  for (const i of shown) if (covers.get(i)) art[i] = covers.get(i);
  return {
    ...rest,
    songList: SONG_LIST,
    current: revealed ? current : null,
    guesses: revealed ? guesses : null,
    done: game.players.map((_, i) => i).filter((i) => typeof guesses[i] === 'number'),
    deckLeft: deck.length,
    sharesClips: true, // versions before this didn't
    clip: (!game.over && (ready.get(current) || {}).preview) || '',
    art, // so eight phones don't each have to ask Apple
  };
}

// ---- What arrives ----

function onRoom(node) {
  if (!room) return;
  if (!node) { closeRoom(room.host ? 'This game has ended.' : `${room.hostName || 'The host'} ended the game.`); return; }
  room.players = Object.entries(node.players || {})
    .map(([id, p]) => ({ id, name: p.name, joined: p.joined }))
    .sort((a, b) => (b.id === node.host) - (a.id === node.host) || a.joined - b.joined);
  room.hostName = (room.players.find((p) => p.id === node.host) || {}).name || 'the host';
  if (room.host) hostUpdate(node.moves || {});
  else guestUpdate(node.game);
  if (room && !els.setupScreen.hidden) renderSetup();
}

function hostUpdate(moves) {
  const game = state.game;
  if (!game || game.over) return;
  let changed = false;
  for (const p of game.players) {
    const left = !room.players.some((q) => q.id === p.id);
    if (left !== !!p.left) { p.left = left; changed = true; }
  }
  if (game.phase === 'guess') {
    game.players.forEach((p, i) => {
      const m = moves[p.id];
      if (!m || m.n !== game.n || p.id === room.uid || game.phase !== 'guess') return;
      if (game.mode === 'timeline') {
        if (i !== game.turn || !Number.isInteger(m.slot) || m.slot < 0 || m.slot > p.cards.length) return;
        game.slot = m.slot;
        lockIn();
      } else if (game.guesses[i] === null && Number.isInteger(m.year)) {
        game.guesses[i] = Math.min(game.maxYear, Math.max(game.minYear, m.year));
        changed = true;
      }
    });
    if (revealIfAllIn()) return;
  }
  if (changed) { save(); renderPlay(); }
}

// Guess the year: reveal once everyone still playing has answered.
function revealIfAllIn() {
  const game = state.game;
  if (game.mode !== 'year' || game.phase !== 'guess') return false;
  if (!game.players.every((p, i) => p.left || game.guesses[i] !== null)) return false;
  lockIn();
  return true;
}

function guestUpdate(text) {
  if (text === room.last) return;
  room.last = text;
  if (!text) {
    state.game = null;
    room.screen = '';
    playShared('');
    show(els.setupScreen);
    renderSetup();
    return;
  }
  const { art, deckLeft, clip, ...game } = JSON.parse(text);
  if (game.songList !== SONG_LIST) {
    closeRoom('Your phones have different versions of the game. Close the app on both, open it again, and rejoin.');
    return;
  }
  for (const [i, url] of Object.entries(art)) covers.set(+i, url);
  const before = state.game;
  const sameSong = before && before.n === game.n && before.phase === game.phase;
  state.game = { ...game, deck: { length: deckLeft }, slot: sameSong ? before.slot : null, guesses: game.guesses || [] };
  if (!before || before.n !== game.n) { room.draft = null; els.art.hidden = true; }

  playShared(clip || '');
  if (game.over) {
    if (room.screen !== 'win') renderWin();
    room.screen = 'win';
    return;
  }
  if (room.screen !== 'play') show(els.playScreen);
  else if (!sameSong && game.phase === 'guess') window.scrollTo(0, 0);
  room.screen = 'play';
  renderPlay();
  explainSilence();
  if (game.phase === 'reveal' && covers.get(game.current)) showArt(covers.get(game.current));
}

// ---- Hearing the music on other phones ----
// For friends who aren't in the same room as the host. It's off to begin with,
// because phones side by side never play quite in time.

// Play the clip the host is playing, or stop for ''.
function playShared(url) {
  room.shared = url;
  const clip = room.sound ? url : '';
  if (clip === room.clip) return;
  room.clip = clip;
  room.pausedHere = false;
  clearTimeout(room.check);
  if (!clip) { stopAudio(); return; }
  els.playerNote.textContent = '';
  els.audio.src = clip;
  els.audio.play().catch((e) => { if (e.name !== 'AbortError') waitForTap(clip); });
  // Some phones hold a song back without saying so.
  room.check = setTimeout(() => {
    if (els.audio.paused && !els.audio.currentTime) waitForTap(clip);
  }, 1500);
}

// A phone can refuse to start a song that wasn't started by a tap. Then the
// next tap anywhere starts it, such as choosing where the song goes.
let blockedClip = '';
function waitForTap(clip) {
  if (!room || room.clip !== clip || room.pausedHere) return;
  blockedClip = clip;
  els.playerNote.textContent = 'Tap anywhere to hear this song.';
}
document.addEventListener('click', (e) => {
  if (!blockedClip) return;
  const clip = blockedClip;
  blockedClip = '';
  // The play button and the sound switch look after themselves.
  if (e.target.closest('#playBtn, .sound-btn')) return;
  if (!room || room.clip !== clip || !els.audio.paused) return;
  els.audio.play().catch(() => waitForTap(clip));
}, true);

// Say why it's quiet if there's no song to play.
function explainSilence() {
  const { game } = state;
  if (!room.sound || room.clip || !game || game.over) return;
  els.playerNote.textContent = game.sharesClips ? 'Waiting for the song…'
    : `No music yet: ${room.hostName}'s phone has an older version of the game. ${room.hostName} needs to close the app, open it again and go back to the game.`;
}

function sharedClipFailed() {
  els.playBtn.classList.remove('playing');
  els.record.classList.remove('playing');
  els.playerNote.textContent = 'Couldn\'t play this song here. The next one should work.';
}

for (const b of fr.soundBtns) {
  b.addEventListener('click', () => {
    room.sound = !room.sound;
    rememberRoom();
    if (room.sound) unlockAudio();
    playShared(room.shared || '');
    if (!room.sound) stopAudio();
    renderSoundButtons();
    if (state.game && !state.game.over) renderPlay();
    explainSilence();
  });
}

function renderSoundButtons() {
  for (const b of fr.soundBtns) {
    b.hidden = !room || room.host;
    b.textContent = room && room.sound ? 'Stop playing music on this phone' : 'Play the music on this phone too';
    b.setAttribute('aria-pressed', String(!!room && room.sound));
  }
}

// ---- Playing ----

const mySeat = () => state.game.players.findIndex((p) => p.id === room.uid);
const iAnswered = () => room.sent === state.game.n || (state.game.done || []).includes(mySeat());
// Whether this phone's player has something to answer right now.
const myMove = () => mySeat() >= 0 && !iAnswered()
  && (state.game.mode === 'year' || state.game.turn === mySeat());

// Lock it in, on any phone in a shared game.
function lockMine() {
  const game = state.game;
  if (!myMove()) return;
  room.sent = game.n;
  if (room.host) {
    if (game.mode === 'timeline') { lockIn(); return; }
    game.guesses[mySeat()] = room.draft;
    if (!revealIfAllIn()) { save(); renderPlay(); }
    return;
  }
  const answer = game.mode === 'timeline' ? { slot: game.slot } : { year: room.draft };
  net.move(room.code, room.uid, { n: game.n, ...answer }).catch((e) => {
    console.error(e);
    if (!room || !state.game || state.game.n !== game.n) return;
    room.sent = 0;
    renderPlay();
    fr.roomNote.textContent = 'That didn\'t go through. Try again.';
  });
  renderPlay();
}

const listNames = (names) => (names.length < 2 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// Who places the next song.
function nextUp() {
  const { players, turn } = state.game;
  for (let k = 1; k <= players.length; k++) {
    const i = (turn + k) % players.length;
    if (!players[i].left) return i === mySeat() ? 'You\'re next!' : `${players[i].name} is next.`;
  }
  return '';
}

// The line that tells you what everyone's waiting for.
function roomMessage() {
  const game = state.game;
  const current = game.players[game.turn];
  if (game.phase === 'reveal') {
    if (game.mode === 'timeline' && !isGameOver()) return nextUp();
    return room.host ? '' : `Waiting for ${room.hostName} to go on.`;
  }
  if (mySeat() < 0) return 'You\'ll be in the next game. For now, you can watch.';
  if (game.mode === 'timeline') {
    if (game.turn === mySeat()) return iAnswered() ? 'Locked in…' : '';
    return current.left ? `${current.name} has left the game.` : `Waiting for ${current.name} to place this song.`;
  }
  if (!iAnswered()) return '';
  return `Locked in. Waiting for ${listNames(waitingFor())}.`;
}

const hasGuessed = (i) => (room.host ? state.game.guesses[i] !== null : state.game.done.includes(i) || (i === mySeat() && iAnswered()));
const waitingFor = () => state.game.players.filter((p, i) => !p.left && !hasGuessed(i)).map((p) => p.name);

// The host's way past someone who has gone quiet.
function skipLabel() {
  const game = state.game;
  if (!room.host || game.phase !== 'guess') return '';
  if (game.mode === 'timeline') return game.turn === mySeat() ? '' : `Skip ${game.players[game.turn].name}'s turn`;
  return iAnswered() ? `Reveal without ${listNames(waitingFor())}` : '';
}
els.skipBtn.addEventListener('click', () => {
  // It appears where Next turn was, so don't take a late tap on that as a skip.
  if (Date.now() - turnStarted < 1500) return;
  if (state.game.mode === 'timeline') nextTurn();
  else lockIn();
});

// ---- Setup screen ----

function renderFriendsSetup() {
  const many = state.settings.where === 'many' || !!room;
  for (const b of $$('[data-where]')) {
    b.setAttribute('aria-pressed', String((b.dataset.where === 'many') === many));
  }
  fr.whereSwitch.hidden = !!room;
  const invited = new URLSearchParams(location.search).get('join');
  fr.localPlayers.hidden = many;
  fr.joinPanel.hidden = !many || !!room;
  fr.createBox.hidden = !!invited;
  fr.lobby.hidden = !room;
  fr.gameCard.hidden = fr.yearsCard.hidden = many && !(room && room.host);
  els.startBtn.hidden = many && !(room && room.host);
  for (const b of [fr.createBtn, fr.joinForm.querySelector('button'), fr.rejoinBtn]) b.disabled = busy;

  renderSoundButtons();

  const back = savedRoom();
  fr.rejoinBtn.hidden = !!room || !back || !!invited;
  if (back) fr.rejoinBtn.textContent = `Go back to game ${back.code}`;
  if (many) els.resumeBtn.hidden = true;
  if (!room) return;

  if (fr.lobbyCode.textContent !== room.code) {
    fr.lobbyCode.textContent = room.code;
    drawQr();
  }
  fr.lobbyPlayers.replaceChildren(...room.players.map((p) => {
    const li = document.createElement('li');
    li.textContent = p.id === room.uid ? `${p.name} (you)` : p.name;
    return li;
  }));
  fr.lobbyNote.textContent = !room.host
    ? (room.sound ? `The music will play on this phone too. Waiting for ${room.hostName} to start.` : `Waiting for ${room.hostName} to start the game.`)
    : room.players.length < 2 ? 'Friends can scan this, or open the app and type the code.'
      : 'The music plays on this phone. Anyone who isn\'t with you can turn it on for theirs.';
  fr.leaveBtn.textContent = room.host ? 'Cancel game' : 'Leave game';
  if (room.host && room.players.length < 2) els.startBtn.disabled = true;
}

for (const b of $$('[data-where]')) {
  b.addEventListener('click', () => {
    state.settings.where = b.dataset.where;
    fr.status.textContent = '';
    save();
    renderSetup();
  });
}

// The code is enough to join, so a failure here just means no picture.
function drawQr() {
  const { code } = room;
  fr.qr.replaceChildren();
  const draw = () => {
    if (!room || room.code !== code || !window.qrcode) return;
    const qr = window.qrcode(0, 'M');
    qr.addData(joinLink());
    qr.make();
    fr.qr.innerHTML = qr.createSvgTag({ scalable: true, margin: 2 });
  };
  if (window.qrcode) { draw(); return; }
  const script = document.createElement('script');
  script.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
  script.integrity = 'sha384-mZT2gIty7ZDdOGkxfP6joZcYdMW1Jvj9dRlfpTmaJAKKXTqzygtB22k7FLe+KZC1';
  script.crossOrigin = 'anonymous';
  script.onload = draw;
  document.head.append(script);
}

// ---- Keeping phones awake during a shared game ----

function keepAwake() {
  if (room && navigator.wakeLock && document.visibilityState === 'visible') {
    navigator.wakeLock.request('screen').then((lock) => { if (!room) lock.release(); else room.stop.push(() => lock.release()); }).catch(() => {});
  }
}
document.addEventListener('visibilitychange', keepAwake);

// ---- Start up ----

const invitedTo = new URLSearchParams(location.search).get('join');
if (invitedTo) {
  state.settings.where = 'many';
  fr.joinCode.value = invitedTo.slice(0, 4).toUpperCase();
}
fr.myName.value = state.settings.myName || '';
startUp();
