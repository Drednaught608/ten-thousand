/*
 * Ten Thousand: Wi-Fi multiplayer, the game side (TenK.MP).
 *
 * Players on the same Wi-Fi each play on their own phone. One device hosts: it runs the real
 * game, exactly as a game on one device runs, and every other device (a guest) is a window onto
 * it. A guest sends its moves ("roll", "bank", "pick die 3") to the host; the host checks it's
 * that player's turn, plays the move and sends everyone the new game along with what happened,
 * so every screen shows the dice tumbling and the chimes as if it happened there. js/net.js does
 * the finding and connecting; this file is what's said once connected.
 *
 * Why it copes with phones dropping out: only the host's copy matters. A guest keeps nothing it
 * can't get again, so coming back is just "connect, say hello, get the whole game". Each device
 * remembers who it is (a random id) and which game it was in, so it slots back into the same
 * seat. Phones go to the home screen all the time, so a player being away is normal: they're
 * marked away, the game waits on their turn (or the computer plays it, if the host chooses),
 * and they're back the moment they return. The host's game is saved after every move, like any
 * game, so if the host stops, it carries on when they open the app again.
 *
 * Messages, guest to host:
 *   hello { name, gameId, rev }   joining (or rejoining) the game
 *   name { name }                 a new name, in the lobby
 *   move { move }                 a move (see applyMove in js/app.js)
 *   away / back                   the app went to the background / came back
 *   leave                         leaving for good
 * host to guests:
 *   welcome { phase, lobby | state, rev, presence, hostId }
 *   reject { reason }             'full', 'started' (they had no seat) or 'unknown'
 *   lobby { lobby }               the player list before the game starts
 *   update { rev, state, event }  the game after a move, and what happened (an event)
 *   presence { presence }         who's here and who's away, by device id
 *   paused / ended                the host stopped the game for now / for good
 *
 * The rules part (seat owners, whose move it is, newer updates) has no network or screen code,
 * so tests/run.js tests it directly.
 */
(function (TenK) {
  'use strict';

  var Store = TenK.Storage || {};
  var DEVICE_KEY = 'tenthousand.device.v1';   // this device's id (per tab in dev mode)
  var GAME_KEY = 'tenthousand.mp.v1';         // the Wi-Fi game this device is in, and its last copy
  var MAX_PLAYERS = 6;
  var STALE_MS = 90000;         // a listing older than this belongs to a host that's gone
  var LISTING_MS = 30000;       // how often a host refreshes its listing
  var REJOIN_MS = 10000;        // how long to look for the game before saying it isn't there
  var RETRY_MS = 4000;          // between attempts to reach a host that's away

  function uid() {
    var s = '';
    var a = new Uint32Array(3);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (var i = 0; i < 3; i++) a[i] = Math.floor(Math.random() * 4294967296);
    for (var j = 0; j < 3; j++) s += a[j].toString(36);
    return s.slice(0, 16);
  }

  function readJson(key) {
    try { return JSON.parse((Store.getItem && Store.getItem(key)) || 'null'); } catch (e) { return null; }
  }
  function writeJson(key, v) {
    if (!Store.setItem) return;
    try { Store.setItem(key, v == null ? '' : JSON.stringify(v)); } catch (e) { /* storage full: carry on */ }
  }

  /** This device's id: made once, then kept (dev mode keeps it per tab, so two tabs are two devices). */
  function deviceId() {
    var id = Store.getItem ? Store.getItem(DEVICE_KEY) : null;
    if (!/^[a-z0-9]{6,24}$/.test(id || '')) {
      id = uid();
      if (Store.setItem) Store.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  // ---------------------------------------------------------------- the rules (tested)

  /** Which device plays a seat (null for a computer player). */
  function ownerOf(st, seat) {
    return st && st.mp && st.mp.owners ? (st.mp.owners[seat] || null) : null;
  }

  /** A seat the computer is playing for someone who's away (the host chose that). */
  function isStandIn(st, seat) {
    return !!(st && st.mp && st.mp.standIn && st.mp.standIn[seat]);
  }

  /** Whether the computer plays this seat: a computer player, or standing in for someone. */
  function isCpuSeat(st, seat) {
    var p = st && st.players && st.players[seat];
    return !!p && (!!p.cpu || isStandIn(st, seat));
  }

  /** The seats a device plays. */
  function seatsOf(st, id) {
    var out = [];
    if (!st || !st.mp || !st.mp.owners) return out;
    st.mp.owners.forEach(function (o, i) { if (o === id) out.push(i); });
    return out;
  }

  var MOVES = { roll: true, bank: true, pass: true, toggle: true };

  /**
   * Whether a device may make this move now: the game isn't over, it's a person's turn (not the
   * computer's, nor a seat the computer's standing in for), that person plays on this device, and
   * it's a move a player can make (guests can't send the computer's whole choice, nor rig dice).
   */
  function mayMove(st, from, m) {
    if (!st || st.over || !m || !MOVES[m.type]) return false;
    if (isCpuSeat(st, st.current)) return false;
    if (ownerOf(st, st.current) !== from) return false;
    if (m.type === 'toggle' && !(m.i >= 0 && m.i < 6 && m.i === Math.floor(m.i))) return false;
    if (m.faces) return false;
    return true;
  }

  /** Each update is numbered; a guest only takes one newer than what it has. */
  function isNewer(have, got) {
    return typeof got === 'number' && isFinite(got) && (typeof have !== 'number' || got > have);
  }

  /** A host's listing is current if it was refreshed recently. */
  function isFresh(info, now) {
    return !!info && typeof info.at === 'number' && (now || Date.now()) - info.at < STALE_MS;
  }

  function cleanName(name) {
    return String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 20);
  }

  /*
   * The lobby, before the game starts: { players: [{ name, cpu, owner }], target, entry }.
   * owner is the device that plays the seat (the host's own seats included); null for a computer.
   */
  function lobbyJoin(lobby, id, name) {
    for (var i = 0; i < lobby.players.length; i++) {
      if (lobby.players[i].owner === id && !lobby.players[i].cpu) {
        if (name) lobby.players[i].name = name;
        return 'ok';
      }
    }
    if (lobby.players.length >= MAX_PLAYERS) return 'full';
    lobby.players.push({ name: name || 'Player', cpu: false, owner: id });
    return 'ok';
  }

  function lobbyLeave(lobby, id) {
    lobby.players = lobby.players.filter(function (p) { return p.cpu || p.owner !== id; });
  }

  /** The new-game setup a lobby starts, and who plays each seat. */
  function lobbySetup(lobby) {
    return {
      setup: {
        players: lobby.players.map(function (p) { return { name: p.name, cpu: !!p.cpu }; }),
        target: lobby.target,
        entry: lobby.entry
      },
      owners: lobby.players.map(function (p) { return p.cpu ? null : p.owner; })
    };
  }

  // ---------------------------------------------------------------- the session

  var Net = function () { return TenK.Net; };
  var me = null;                // this device's id
  var role = null;              // 'host', 'guest' or null
  var link = null;              // the matchmaking connection (js/net.js)
  var netInfo = null;           // { topic, key, id } for this Wi-Fi
  var handlers = {};
  var visible = true;

  // Host
  var lobby = null;             // before the game starts
  var game = null;              // the game, once started (the host's own copy is the app's)
  var gameId = null;
  var rev = 0;
  var channels = {};            // guest device id -> channel
  var presence = {};            // device id -> 'here' | 'away'
  var stopAnswering = null;
  var listingTimer = null;
  var hostName = '';

  // Guest
  var hostId = null;
  var channel = null;
  var myRev = null;
  var phase = null;             // 'lobby' or 'playing'
  var leaving = false;
  var retryTimer = null;
  var rejoinTimer = null;
  var joinInfo = null;          // the listing of the game being joined
  var watchingGames = null;     // unsubscribe for the Nearby list

  function on(name, fn) { handlers[name] = fn; }
  function emit(name) {
    var fn = handlers[name];
    if (fn) fn.apply(null, Array.prototype.slice.call(arguments, 1));
  }
  function status(s, detail) { emit('status', s, detail); }

  function saved() { return readJson(GAME_KEY); }
  function save(extra) {
    var s = saved() || {};
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) s[k] = extra[k];
    writeJson(GAME_KEY, s);
  }
  function forget() { writeJson(GAME_KEY, null); }

  /** The matchmaking connection for this Wi-Fi (made once, then reused). */
  function ensureLink(will) {
    if (link && !will) return Promise.resolve(link);
    return (netInfo ? Promise.resolve(netInfo) : Net().networkKey()).then(function (info) {
      netInfo = info;
      if (link && will) { try { link.close(); } catch (e) { /* gone already */ } link = null; }
      return Net().connect({ topic: info.topic, key: info.key, deviceId: me, will: will || null });
    }).then(function (l) { link = l; return l; });
  }

  function closeLink() {
    if (watchingGames) { try { watchingGames(); } catch (e) { /* closed */ } watchingGames = null; }
    if (stopAnswering) { try { stopAnswering(); } catch (e) { /* closed */ } stopAnswering = null; }
    if (link) { try { link.close(); } catch (e) { /* closed */ } link = null; }
  }

  // ------------------------------------------------ Nearby games

  /** Keep the Nearby list coming (the 'games' handler gets every change). Returns stop(). */
  function watchGames() {
    me = me || deviceId();
    var games = {};
    var stopped = false;
    function publish() {
      var now = Date.now(), list = [];
      for (var id in games) if (isFresh(games[id], now)) list.push(games[id]);
      list.sort(function (a, b) { return b.at - a.at; });
      emit('games', list);
    }
    var tick = setInterval(publish, 5000);
    status('searching');
    ensureLink().then(function (l) {
      if (stopped) return;
      status('ready');
      var pattern = 'games/+';
      l.subscribe(pattern, function (info, sub) {
        var id = sub.split('/')[1];
        if (info && info.gameId === id) games[id] = info;
        else delete games[id];
        publish();
      });
      watchingGames = function () { l.unsubscribe(pattern); };
    }).catch(function (e) { if (!stopped) status('offline', e && e.code); });
    return function () {
      stopped = true;
      clearInterval(tick);
      if (watchingGames) { watchingGames(); watchingGames = null; }
    };
  }

  // ------------------------------------------------ hosting

  /** Open a lobby on this Wi-Fi. `name`: the host's name, for the Nearby list and first seat. */
  function host(name, settings) {
    me = me || deviceId();
    role = 'host';
    gameId = uid();
    rev = 0;
    game = null;
    hostName = cleanName(name) || 'Player';
    lobby = { players: [{ name: hostName, cpu: false, owner: me }], target: settings.target, entry: settings.entry };
    presence = {};
    presence[me] = 'here';
    save({ role: 'host', gameId: gameId, hostId: me, hostName: hostName, paused: false, state: null, rev: 0 });
    return openHost();
  }

  /** Host the saved game again (after the app was closed, or "Continue later"). */
  function resumeHost(st) {
    me = me || deviceId();
    role = 'host';
    game = st;
    lobby = null;
    var s = saved() || {};
    // The Wi-Fi game keeps the id it was listed under from the lobby on (guests remember that
    // one), even through rematches, which are new games with ids of their own.
    gameId = (s.role === 'host' && s.gameId) || st.id;
    rev = (s.rev || 0) + 1;
    hostName = s.hostName || (st.players[seatsOf(st, me)[0]] || {}).name || 'Player';
    presence = {};
    presence[me] = 'here';
    save({ role: 'host', gameId: gameId, hostId: me, hostName: hostName, paused: false, state: st, rev: rev });
    return openHost();
  }

  function openHost() {
    status('connecting');
    return ensureLink('games/' + gameId).then(function (l) {
      if (role !== 'host') return;
      stopAnswering = Net().answerCalls(l, me, onGuestChannel);
      publishListing();
      clearInterval(listingTimer);
      listingTimer = setInterval(publishListing, LISTING_MS);
      l.onStatus(function (s) { if (s === 'up' && role === 'host') publishListing(); });
      status('hosting');
    }).catch(function (e) {
      status('offline', e && e.code);
      throw e;
    });
  }

  function listingPlayers() {
    if (game) return game.players.map(function (p) { return p.name; });
    return lobby ? lobby.players.map(function (p) { return p.name; }) : [];
  }

  function publishListing() {
    if (!link || role !== 'host') return;
    link.publish('games/' + gameId, {
      gameId: gameId, hostId: me, hostName: hostName, players: listingPlayers(),
      phase: game ? 'playing' : 'lobby', at: Date.now()
    }, { retain: true });
  }

  function onGuestChannel(ch, from) {
    if (channels[from] && channels[from] !== ch) { try { channels[from].close(); } catch (e) { /* closed */ } }
    channels[from] = ch;
    ch.onMessage(function (m) { hostReceive(from, ch, m); });
    ch.onClose(function () {
      if (channels[from] !== ch) return;
      delete channels[from];
      setPresence(from, 'away');
    });
  }

  function hostReceive(from, ch, m) {
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'hello') {
      if (!game && lobby) {
        if (lobbyJoin(lobby, from, cleanName(m.name)) === 'full') { ch.send({ t: 'reject', reason: 'full' }); return; }
        presence[from] = 'here';
        ch.send({ t: 'welcome', phase: 'lobby', lobby: lobby, hostId: me });
        lobbyChanged();
      } else if (game) {
        if (!seatsOf(game, from).length) { ch.send({ t: 'reject', reason: 'started' }); return; }
        ch.send({ t: 'welcome', phase: 'playing', state: game, rev: rev, hostId: me, presence: presence });
        setPresence(from, 'here');
      } else {
        ch.send({ t: 'reject', reason: 'unknown' });
      }
    } else if (m.t === 'name' && lobby && !game) {
      lobbyJoin(lobby, from, cleanName(m.name));
      lobbyChanged();
    } else if (m.t === 'move' && game) {
      emit('move', from, m.move);
    } else if (m.t === 'away') {
      setPresence(from, 'away');
    } else if (m.t === 'back') {
      setPresence(from, 'here');
    } else if (m.t === 'leave') {
      if (lobby && !game) { lobbyLeave(lobby, from); lobbyChanged(); }
      else setPresence(from, 'away');
    }
  }

  function sendAll(msg) {
    for (var id in channels) {
      if (Object.prototype.hasOwnProperty.call(channels, id)) {
        try { channels[id].send(msg); } catch (e) { /* closing: it'll be marked away */ }
      }
    }
  }

  /** The host changed the lobby (or a guest did): show it here and send it to everyone. */
  function lobbyChanged() {
    sendAll({ t: 'lobby', lobby: lobby });
    publishListing();
    emit('lobby', lobby, me);
  }

  /** Host: change the lobby (add a computer, reorder, rename, settings), then share it. */
  function editLobby(fn) {
    if (!lobby || game) return;
    fn(lobby);
    lobbyChanged();
  }

  function setPresence(id, p) {
    if (presence[id] === p) return;
    presence[id] = p;
    if (role === 'host') sendAll({ t: 'presence', presence: presence });
    emit('presence', presence);
  }

  /**
   * Host: the game started, or moved on. Sends the game and what happened (an event from
   * applyMove in js/app.js, or { type: 'start' }) to every guest, and keeps the game saved.
   */
  function broadcast(st, ev) {
    if (role !== 'host') return;
    if (lobby) lobby = null;   // started: the lobby's done
    game = st;
    rev++;
    save({ state: st, rev: rev, paused: false });
    sendAll({ t: 'update', rev: rev, state: st, event: ev || null });
    if (ev && ev.type === 'start') publishListing();
  }

  /** Host: stop for now ("Continue later"). The game stays saved; guests are told. */
  function pause() {
    if (role !== 'host') return;
    sendAll({ t: 'paused' });
    endHosting();
    save({ paused: true });
  }

  /** Host: stop for good (a new game here, or the lobby was cancelled). */
  function end() {
    if (role !== 'host') return;
    sendAll({ t: 'ended' });
    endHosting();
    forget();
  }

  function endHosting() {
    clearInterval(listingTimer);
    if (link && gameId) { try { link.clear('games/' + gameId); } catch (e) { /* offline */ } }
    for (var id in channels) {
      if (Object.prototype.hasOwnProperty.call(channels, id)) { try { channels[id].close(); } catch (e) { /* closed */ } }
    }
    channels = {};
    closeLink();
    role = null;
    lobby = null;
    game = null;
    status('idle');
  }

  // ------------------------------------------------ joining

  /** Join a game from the Nearby list, as `name`. */
  function join(info, name) {
    me = me || deviceId();
    role = 'guest';
    leaving = false;
    joinInfo = info;
    hostId = info.hostId;
    gameId = info.gameId;
    myRev = null;
    phase = null;
    save({ role: 'guest', gameId: gameId, hostId: hostId, hostName: info.hostName, name: cleanName(name), paused: false });
    return connectToHost(cleanName(name));
  }

  function connectToHost(name) {
    status('connecting');
    return ensureLink().then(function (l) {
      return Net().call(l, { from: me, to: hostId });
    }).then(function (ch) {
      if (role !== 'guest' || leaving) { ch.close(); return; }
      if (channel && channel !== ch) { try { channel.close(); } catch (e) { /* closed */ } }
      channel = ch;
      ch.onMessage(guestReceive);
      ch.onClose(function () {
        if (channel !== ch) return;
        channel = null;
        if (role === 'guest' && !leaving) lostHost();
      });
      var s = saved() || {};
      ch.send({ t: 'hello', name: name || s.name || '', gameId: gameId, rev: myRev });
      if (!visible) ch.send({ t: 'away' });
    });
  }

  function guestReceive(m) {
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'welcome') {
      clearTimeout(rejoinTimer);
      clearTimeout(retryTimer);
      phase = m.phase;
      status('connected');
      if (m.phase === 'lobby') emit('lobby', m.lobby, me, m.hostId);
      else {
        myRev = m.rev;
        save({ state: m.state, rev: m.rev });
        if (m.presence) { presence = m.presence; emit('presence', presence); }
        emit('welcome', m.state);
      }
    } else if (m.t === 'reject') {
      clearTimeout(rejoinTimer);
      var reason = m.reason;
      leaveQuietly();
      emit('rejected', reason);
    } else if (m.t === 'lobby') {
      emit('lobby', m.lobby, me, hostId);
    } else if (m.t === 'update') {
      if (!isNewer(myRev, m.rev)) return;
      myRev = m.rev;
      phase = 'playing';
      save({ state: m.state, rev: m.rev });
      emit('update', m.state, m.event);
    } else if (m.t === 'presence') {
      presence = m.presence || {};
      emit('presence', presence);
    } else if (m.t === 'paused') {
      save({ paused: true });
      leaveQuietly(true);
      emit('paused');
    } else if (m.t === 'ended') {
      forget();
      leaveQuietly();
      emit('ended');
    }
  }

  /** The host stopped answering while we're in the game: wait for them, trying again now and then. */
  function lostHost() {
    presence[hostId] = 'away';
    emit('presence', presence);
    status('host-away');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(function retry() {
      if (role !== 'guest' || leaving || channel) return;
      if (!visible) return;   // tried again when we're back (see setVisible)
      connectToHost().catch(function () {
        retryTimer = setTimeout(retry, RETRY_MS);
      });
    }, RETRY_MS);
  }

  /**
   * Coming back to the game (the app reopened, or brought back from the home screen): find it and
   * reconnect. If it can't be found within REJOIN_MS, 'rejoin-failed' says so (the screen offers
   * Try again, or going back to your own game).
   */
  function rejoin() {
    var s = saved();
    if (!s || s.role !== 'guest' || s.paused) return false;
    me = me || deviceId();
    role = 'guest';
    leaving = false;
    hostId = s.hostId;
    gameId = s.gameId;
    myRev = null;   // take the host's game whatever it is: it's the true one
    status('rejoining');
    clearTimeout(rejoinTimer);
    rejoinTimer = setTimeout(function () {
      if (channel || role !== 'guest') return;
      status('rejoin-failed');
      emit('rejoin-failed', s.hostName || 'The host');
    }, REJOIN_MS);
    (function attempt() {
      connectToHost(s.name).catch(function () {
        if (channel || role !== 'guest' || leaving) return;
        retryTimer = setTimeout(attempt, 2000);
      });
    })();
    return true;
  }

  /** Guest: send a move to the host. */
  function sendMove(m) {
    if (role !== 'guest' || !channel) return false;
    channel.send({ t: 'move', move: m });
    return true;
  }

  /** Guest: a new name, while waiting in the lobby. */
  function rename(name) {
    save({ name: cleanName(name) });
    if (role === 'guest' && channel) channel.send({ t: 'name', name: cleanName(name) });
  }

  /** Guest: leave the game (back to your own game). */
  function leave() {
    if (role === 'guest' && channel) { try { channel.send({ t: 'leave' }); } catch (e) { /* closed */ } }
    forget();
    leaveQuietly();
  }

  function leaveQuietly(keep) {
    leaving = true;
    clearTimeout(retryTimer);
    clearTimeout(rejoinTimer);
    if (channel) { try { channel.close(); } catch (e) { /* closed */ } channel = null; }
    closeLink();
    role = null;
    phase = null;
    if (!keep) joinInfo = null;
    status('idle');
  }

  /** The page went to the background or came back (js/app.js tells us). */
  function setVisible(v) {
    if (visible === v) return;
    visible = v;
    if (role === 'guest') {
      if (channel) channel.send({ t: v ? 'back' : 'away' });
      else if (v && !leaving) rejoin();
    } else if (role === 'host') {
      setPresence(me, v ? 'here' : 'away');
      if (v && !link) openHost().catch(function () { /* status says offline */ });
    }
  }

  TenK.MP = {
    available: function () { return !!(TenK.Net && TenK.Net.available()); },
    on: on,
    me: function () { me = me || deviceId(); return me; },
    role: function () { return role; },
    isHost: function () { return role === 'host'; },
    isGuest: function () { return role === 'guest'; },
    connected: function () { return role === 'guest' ? !!channel : role === 'host'; },
    presence: function () { return presence; },
    saved: saved,
    forget: forget,
    // Nearby
    watchGames: watchGames,
    // Host
    host: host,
    resumeHost: resumeHost,
    editLobby: editLobby,
    lobby: function () { return lobby; },
    lobbySetup: lobbySetup,
    broadcast: broadcast,
    pause: pause,
    end: end,
    // Guest
    join: join,
    rejoin: rejoin,
    sendMove: sendMove,
    rename: rename,
    leave: leave,
    setVisible: setVisible,
    // The rules, for js/app.js and tests
    ownerOf: ownerOf,
    isCpuSeat: isCpuSeat,
    isStandIn: isStandIn,
    seatsOf: seatsOf,
    mayMove: mayMove,
    isNewer: isNewer,
    isFresh: isFresh,
    lobbyJoin: lobbyJoin,
    lobbyLeave: lobbyLeave,
    MAX_PLAYERS: MAX_PLAYERS
  };
})(window.TenK = window.TenK || {});
