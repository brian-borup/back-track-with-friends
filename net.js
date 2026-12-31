// Talks to Firebase, where a shared game is stored while it's being played.
// Loaded only when a game is created or joined, so playing on one phone never
// needs it. Who can change what is set by database.rules.json, which has to be
// pasted into the Firebase console by hand after any change.
//
// games/{CODE}: {
//   host: uid, created: time,
//   players: { uid: { name, joined } }     written by each player for themselves
//   moves:   { uid: { n, slot | year } }   each player's answer to song number n,
//                                          or n: 0 to ask for the song clips too
//   game: JSON text                        written only by the host's phone
// }
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js';
import {
  getDatabase, ref, get, set, remove, onValue, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-database.js';

// These settings identify the project; they aren't secret.
const app = initializeApp({
  apiKey: 'AIzaSyCHZMuC3phXM-D_tF94qOceqTigbFi8LYM',
  authDomain: 'back-track-with-friends.firebaseapp.com',
  databaseURL: 'https://back-track-with-friends-default-rtdb.firebaseio.com',
  projectId: 'back-track-with-friends',
  storageBucket: 'back-track-with-friends.firebasestorage.app',
  messagingSenderId: '131274131221',
  appId: '1:131274131221:web:bf5aa56480ecdea2d98b1c',
});
const db = getDatabase(app);
const at = (...path) => ref(db, ['games', ...path].join('/'));

// Gives this phone a lasting id without anyone making an account.
export const connect = async () => {
  const auth = getAuth(app);
  await auth.authStateReady();
  return (auth.currentUser || (await signInAnonymously(auth)).user).uid;
};

// Fails if the code is already in use by someone else's game.
export const create = (code, uid, name) => set(at(code), {
  host: uid, created: serverTimestamp(), players: { [uid]: { name, joined: serverTimestamp() } },
});
export const read = async (code) => (await get(at(code))).val();
export const join = (code, uid, name) => set(at(code, 'players', uid), { name, joined: serverTimestamp() });
export const move = (code, uid, answer) => set(at(code, 'moves', uid), answer);
export const publish = (code, game) => set(at(code, 'game'), game);
export const leave = (code, uid) => remove(at(code, 'players', uid));
export const end = (code) => remove(at(code));

// Calls back with the whole game whenever anything in it changes, or with null
// once it's gone. Returns a function that stops listening.
export const watch = (code, onChange, onError) => onValue(at(code), (snap) => onChange(snap.val()), onError);
export const watchConnection = (onChange) => onValue(ref(db, '.info/connected'), (snap) => onChange(snap.val()));
