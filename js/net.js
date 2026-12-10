/*
 * Ten Thousand: Wi-Fi multiplayer, the network side (TenK.Net).
 *
 * How phones on the same Wi-Fi find each other without a server of our own:
 *
 *  1. The Wi-Fi's public address. Every device on a home Wi-Fi reaches the internet through the
 *     router, so they all share one public address. A free STUN server (Google's or
 *     Cloudflare's, the same kind every video call uses) tells a device what it is. From it come
 *     a private name for this Wi-Fi's "room" and a key to scramble its messages (networkKey).
 *  2. A meeting place. Free public MQTT brokers (message boards that anyone can post to and
 *     listen on) pass short messages between devices in the same room: a host's listing of its
 *     game, and the two-message handshake that connects a guest to it (connect, below). This is
 *     the only part that needs the internet.
 *  3. A direct line. After the handshake, the two devices talk directly over a WebRTC data
 *     channel (call / answerCalls), over the Wi-Fi itself, and the broker plays no part.
 *
 * Topics on the broker, under tenthousand/v1/<room>:
 *   games/<gameId>   a host's listing of its game, kept by the broker (retained) so a device
 *                    that starts listening sees it at once; cleared when the host stops or
 *                    vanishes (the broker posts the host's "last will", an empty listing).
 *   inbox/<device>   messages to one device: a WebRTC offer, or the answer to one.
 *
 * Privacy: the room's name and the key both come from hashing the Wi-Fi's public address, and
 * every message is encrypted (AES-GCM), so someone browsing the public broker sees only
 * gibberish under a meaningless name. It isn't strong security (someone who knows your public
 * address could work out the key), but nothing sensitive passes: first names, game listings,
 * and connection details. The game itself goes directly between the devices, encrypted by WebRTC.
 *
 * The MQTT client here is deliberately small: MQTT 3.1.1 over a WebSocket, with only what's
 * needed (connect with a last will, subscribe, publish with retain, ping). It talks to several
 * brokers at once and drops the copies that arrive from more than one.
 */
(function (TenK) {
  'use strict';

  var BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081'
  ];
  var STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
  var BROKER_WAIT_MS = 6000;    // at least one broker by then, or give up
  var KEEPALIVE_S = 30;         // the broker posts the last will after 1.5x this of silence
  var PING_MS = 20000;
  var ADDRESS_WAIT_MS = 4000;   // how long the STUN probe waits
  var ICE_WAIT_MS = 2500;       // gathering connection details before sending them
  var ANSWER_WAIT_MS = 8000;    // a host to answer a call
  var BEAT_MS = 3000, BEAT_LOST_MS = 9000;   // the direct line's heartbeat

  var enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  var dec = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

  function subtle() { return window.crypto && window.crypto.subtle; }
  function randomBytes(n) {
    var a = new Uint8Array(n);
    window.crypto.getRandomValues(a);
    return a;
  }
  function randomId() {
    var a = randomBytes(8), s = '';
    for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16);
    return s;
  }
  function err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }

  function available() {
    var loc = window.location || {};
    return !!(window.isSecureContext !== false && loc.protocol !== 'file:' &&
      window.WebSocket && window.RTCPeerConnection && subtle() && enc);
  }

  // ---------------------------------------------------------------- the Wi-Fi's room and key

  /** The Wi-Fi's public address, from a STUN server: IPv4, or an IPv6 address's /64 prefix. */
  function publicAddress() {
    return new Promise(function (resolve, reject) {
      var pc, done = false, v4 = null, v6 = null;
      function finish() {
        if (done) return;
        done = true;
        try { pc.close(); } catch (e) { /* closed */ }
        if (v4) resolve(v4);
        else if (v6) resolve(v6);
        else reject(err('no-network', 'Couldn’t find this network’s public address'));
      }
      try {
        pc = new RTCPeerConnection({ iceServers: STUN });
        pc.createDataChannel('probe');
        pc.onicecandidate = function (e) {
          if (!e.candidate) { finish(); return; }
          var c = e.candidate.candidate || '';
          if (!/ typ srflx/.test(c)) return;
          var addr = c.split(' ')[4];
          if (!addr) return;
          if (addr.indexOf(':') < 0) { v4 = addr; finish(); }
          else if (!v6) v6 = addr.split(':').slice(0, 4).join(':');
        };
        pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).catch(finish);
        setTimeout(finish, ADDRESS_WAIT_MS);
      } catch (e) { finish(); }
    });
  }

  function hex(buf) {
    var a = new Uint8Array(buf), s = '';
    for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16);
    return s;
  }

  /** The room name and key for an address (separate from the probe, so it can be tested). */
  function deriveKeys(address) {
    var s = subtle();
    return Promise.all([
      s.digest('SHA-256', enc.encode('tenthousand-topic:' + address)),
      s.digest('SHA-256', enc.encode('tenthousand-key:' + address))
    ]).then(function (h) {
      var id = hex(h[0]).slice(0, 20);
      return s.importKey('raw', h[1], { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']).then(function (key) {
        return { id: id, topic: 'tenthousand/v1/' + id, key: key };
      });
    });
  }

  function networkKey() {
    return publicAddress().then(deriveKeys);
  }

  /** Encrypt something as JSON: a random 12-byte IV, then the ciphertext. */
  function seal(key, obj) {
    var iv = randomBytes(12);
    return subtle().encrypt({ name: 'AES-GCM', iv: iv }, key, enc.encode(JSON.stringify(obj))).then(function (ct) {
      var out = new Uint8Array(12 + ct.byteLength);
      out.set(iv, 0);
      out.set(new Uint8Array(ct), 12);
      return out;
    });
  }

  /** Decrypt what seal made; null if it isn't ours or was changed on the way. */
  function open(key, bytes) {
    if (!bytes || bytes.length < 13) return Promise.resolve(null);
    return subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)).then(function (pt) {
      try { return JSON.parse(dec.decode(pt)); } catch (e) { return null; }
    }, function () { return null; });
  }

  // ---------------------------------------------------------------- MQTT packets

  /** MQTT's "remaining length": 7 bits a byte, low first, the top bit meaning "more follows". */
  function encodeLength(n) {
    var out = [];
    do {
      var b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b |= 128;
      out.push(b);
    } while (n > 0);
    return out;
  }

  /** Read a remaining length at `pos`: { value, size }, or null if the bytes aren't all here yet. */
  function decodeLength(buf, pos) {
    var mult = 1, value = 0, size = 0;
    for (;;) {
      if (pos + size >= buf.length) return null;
      var b = buf[pos + size];
      size++;
      value += (b & 127) * mult;
      if (!(b & 128)) return { value: value, size: size };
      mult *= 128;
      if (size >= 4) throw err('bad-packet');
    }
  }

  function str(s) {
    var b = enc.encode(s);
    return [b.length >> 8, b.length & 255].concat(Array.prototype.slice.call(b));
  }
  function bin(bytes) {
    return [bytes.length >> 8, bytes.length & 255].concat(Array.prototype.slice.call(bytes));
  }
  function packet(first, body) {
    return new Uint8Array([first].concat(encodeLength(body.length), body));
  }

  /** CONNECT: a clean session, a keepalive, and optionally a last will (a retained publish). */
  function encodeConnect(o) {
    var flags = 0x02;   // clean session
    var payload = str(o.clientId);
    if (o.will) {
      flags |= 0x04 | (o.will.retain ? 0x20 : 0);
      payload = payload.concat(str(o.will.topic), bin(o.will.payload || new Uint8Array(0)));
    }
    var ka = o.keepalive || KEEPALIVE_S;
    return packet(0x10, str('MQTT').concat([4, flags, ka >> 8, ka & 255], payload));
  }

  function encodeSubscribe(id, topics) {
    var body = [id >> 8, id & 255];
    topics.forEach(function (t) { body = body.concat(str(t), [0]); });
    return packet(0x82, body);
  }

  function encodeUnsubscribe(id, topics) {
    var body = [id >> 8, id & 255];
    topics.forEach(function (t) { body = body.concat(str(t)); });
    return packet(0xa2, body);
  }

  function encodePublish(topic, payload, retain) {
    var body = str(topic).concat(Array.prototype.slice.call(payload || []));
    return packet(0x30 | (retain ? 1 : 0), body);
  }

  var PINGREQ = new Uint8Array([0xc0, 0]), DISCONNECT = new Uint8Array([0xe0, 0]);

  /**
   * Reads packets out of a stream of bytes: a WebSocket frame can hold several packets, or part
   * of one. push(bytes) returns the whole packets so far:
   * { type: 'connack', code } | { type: 'publish', topic, payload, retain } | { type: 'suback' |
   * 'unsuback' | 'pingresp' | 'other' }.
   */
  function Parser() { this.buf = new Uint8Array(0); }
  Parser.prototype.push = function (bytes) {
    var joined = new Uint8Array(this.buf.length + bytes.length);
    joined.set(this.buf, 0);
    joined.set(bytes, this.buf.length);
    var out = [], pos = 0;
    while (pos < joined.length) {
      var len = decodeLength(joined, pos + 1);
      if (!len) break;
      var start = pos + 1 + len.size, end = start + len.value;
      if (end > joined.length) break;
      out.push(readPacket(joined[pos], joined.subarray(start, end)));
      pos = end;
    }
    this.buf = joined.slice(pos);
    return out;
  };

  function readPacket(first, body) {
    var type = first >> 4;
    if (type === 2) return { type: 'connack', code: body[1] };
    if (type === 3) {
      var tlen = (body[0] << 8) | body[1];
      var topic = dec.decode(body.subarray(2, 2 + tlen));
      var qos = (first >> 1) & 3;
      var at = 2 + tlen + (qos ? 2 : 0);   // QoS 1/2 carry a packet id (we only ask for 0)
      return { type: 'publish', topic: topic, payload: body.slice(at), retain: !!(first & 1) };
    }
    if (type === 9) return { type: 'suback' };
    if (type === 11) return { type: 'unsuback' };
    if (type === 13) return { type: 'pingresp' };
    return { type: 'other' };
  }

  /** MQTT topic patterns: + is one level, # is everything below. */
  function topicMatches(pattern, topic) {
    var p = pattern.split('/'), t = topic.split('/');
    for (var i = 0; i < p.length; i++) {
      if (p[i] === '#') return true;
      if (i >= t.length) return false;
      if (p[i] !== '+' && p[i] !== t[i]) return false;
    }
    return p.length === t.length;
  }

  // ---------------------------------------------------------------- the meeting place

  /**
   * Connect to the brokers for a room. Resolves with a link once at least one is up:
   *   publish(subtopic, obj, { retain })   encrypted, to every broker that's up
   *   clear(subtopic)                      remove a retained message (an empty retained publish)
   *   subscribe(pattern, fn(obj | null, subtopic))   null: a retained message was cleared
   *   unsubscribe(pattern)
   *   onStatus(fn('up' | 'down'))
   *   close()
   * Subtopics are under the room (`topic`). `will`: a subtopic the brokers clear if this device
   * vanishes without saying goodbye (a host's listing).
   */
  function connect(o) {
    var base = o.topic + '/';
    var key = o.key;
    var subs = [];            // { pattern, fn }
    var socks = [];
    var closed = false;
    var seen = {}, seenOrder = [];
    var statusFns = [];
    var wasUp = false;
    var nextId = 1;

    function upCount() { return socks.filter(function (s) { return s.up; }).length; }
    function noteStatus() {
      var up = upCount() > 0;
      if (up === wasUp) return;
      wasUp = up;
      statusFns.forEach(function (fn) { try { fn(up ? 'up' : 'down'); } catch (e) { /* caller's problem */ } });
    }
    function sendTo(s, bytes) {
      if (s.ws && s.ws.readyState === 1) { try { s.ws.send(bytes); } catch (e) { /* closing */ } }
    }
    function sendAll(bytes) { socks.forEach(function (s) { if (s.up) sendTo(s, bytes); }); }
    function firstTime(id) {
      if (!id || seen[id]) return false;
      seen[id] = true;
      seenOrder.push(id);
      if (seenOrder.length > 500) delete seen[seenOrder.shift()];
      return true;
    }

    function deliver(p) {
      if (p.topic.indexOf(base) !== 0) return;
      var sub = p.topic.slice(base.length);
      var targets = subs.filter(function (s) { return topicMatches(s.pattern, sub); });
      if (!targets.length) return;
      if (!p.payload.length) {
        targets.forEach(function (s) { s.fn(null, sub); });
        return;
      }
      open(key, p.payload).then(function (m) {
        if (!m || !firstTime(m.i)) return;
        targets.forEach(function (s) { if (subs.indexOf(s) >= 0) s.fn(m.d, sub); });
      });
    }

    function openSock(s) {
      if (closed) return;
      var ws;
      try { ws = new WebSocket(s.url, 'mqtt'); } catch (e) { retry(s); return; }
      s.ws = ws;
      s.up = false;
      ws.binaryType = 'arraybuffer';
      var parser = new Parser();
      ws.onopen = function () {
        sendTo(s, encodeConnect({
          clientId: 'tk' + randomId(),
          keepalive: KEEPALIVE_S,
          will: o.will ? { topic: base + o.will, payload: new Uint8Array(0), retain: true } : null
        }));
      };
      ws.onmessage = function (e) {
        var packets;
        try { packets = parser.push(new Uint8Array(e.data)); } catch (x) { ws.close(); return; }
        packets.forEach(function (p) {
          if (p.type === 'connack') {
            if (p.code !== 0) { ws.close(); return; }
            s.up = true;
            s.everUp = true;
            s.tries = 0;
            if (subs.length) sendTo(s, encodeSubscribe(nextId++ & 0xffff || 1, subs.map(function (x) { return base + x.pattern; })));
            clearInterval(s.ping);
            s.ping = setInterval(function () { sendTo(s, PINGREQ); }, PING_MS);
            noteStatus();
            if (ready) { ready(); ready = null; }
          } else if (p.type === 'publish') {
            deliver(p);
          }
        });
      };
      ws.onclose = ws.onerror = function () {
        if (s.ws !== ws) return;
        s.ws = null;
        s.up = false;
        clearInterval(s.ping);
        noteStatus();
        retry(s);
      };
    }
    function retry(s) {
      if (closed) return;
      s.tries = (s.tries || 0) + 1;
      if (!s.everUp && s.tries > 3) return;   // a broker that's never answered (down, or blocked here): leave it be
      clearTimeout(s.timer);
      s.timer = setTimeout(function () { openSock(s); }, Math.min(30000, 1000 * Math.pow(2, s.tries)));
    }

    var ready = null;
    var link = {
      publish: function (sub, obj, opts) {
        return seal(key, { i: randomId(), d: obj }).then(function (bytes) {
          sendAll(encodePublish(base + sub, bytes, !!(opts && opts.retain)));
        });
      },
      clear: function (sub) { sendAll(encodePublish(base + sub, new Uint8Array(0), true)); },
      subscribe: function (pattern, fn) {
        subs.push({ pattern: pattern, fn: fn });
        sendAll(encodeSubscribe(nextId++ & 0xffff || 1, [base + pattern]));
      },
      unsubscribe: function (pattern) {
        subs = subs.filter(function (s) { return s.pattern !== pattern; });
        sendAll(encodeUnsubscribe(nextId++ & 0xffff || 1, [base + pattern]));
      },
      onStatus: function (fn) { statusFns.push(fn); },
      up: function () { return upCount() > 0; },
      close: function () {
        closed = true;
        socks.forEach(function (s) {
          clearInterval(s.ping);
          clearTimeout(s.timer);
          if (s.ws) {
            sendTo(s, DISCONNECT);   // a goodbye: the brokers don't post the will
            try { s.ws.close(); } catch (e) { /* closed */ }
          }
          s.ws = null;
          s.up = false;
        });
      }
    };

    return new Promise(function (resolve, reject) {
      ready = function () { resolve(link); };
      socks = BROKERS.map(function (url) { return { url: url, ws: null, up: false, tries: 0 }; });
      socks.forEach(openSock);
      setTimeout(function () {
        if (ready) { ready = null; link.close(); reject(err('no-broker', 'Couldn’t reach a matchmaking server')); }
      }, BROKER_WAIT_MS);
    });
  }

  // ---------------------------------------------------------------- direct lines

  /** Wait until the connection details are all gathered (or long enough), so one message carries them. */
  function gathered(pc) {
    return new Promise(function (resolve) {
      if (pc.iceGatheringState === 'complete') { resolve(); return; }
      var t = setTimeout(resolve, ICE_WAIT_MS);
      pc.addEventListener('icegatheringstatechange', function () {
        if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); }
      });
    });
  }

  /**
   * A device's inbox on a link: one subscription, shared by the calls it makes and answers.
   * Offers go to `onOffer`; answers to whichever call is waiting for them (by sid).
   */
  function inbox(link, me) {
    if (!link._inboxes) link._inboxes = {};
    if (link._inboxes[me]) return link._inboxes[me];
    var box = { waiting: {}, onOffer: null };
    link.subscribe('inbox/' + me, function (m) {
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'offer' && box.onOffer) box.onOffer(m);
      else if (m.t === 'answer' && box.waiting[m.sid]) {
        var fn = box.waiting[m.sid];
        delete box.waiting[m.sid];
        fn(m);
      }
    });
    link._inboxes[me] = box;
    return box;
  }

  /**
   * A data channel, wrapped: send(obj), onMessage(fn), onClose(fn) (once), close(), peerId.
   * Both ends send a small heartbeat; a line that goes quiet for BEAT_LOST_MS counts as closed.
   */
  function wrap(pc, dc, peerId) {
    var msgFns = [], closeFns = [], ended = false, lastHeard = Date.now();
    function end() {
      if (ended) return;
      ended = true;
      clearInterval(beat);
      try { dc.close(); } catch (e) { /* closed */ }
      try { pc.close(); } catch (e) { /* closed */ }
      closeFns.forEach(function (fn) { try { fn(); } catch (e) { /* caller's problem */ } });
    }
    var beat = setInterval(function () {
      if (Date.now() - lastHeard > BEAT_LOST_MS) { end(); return; }
      if (dc.readyState === 'open') { try { dc.send('~'); } catch (e) { end(); } }
    }, BEAT_MS);
    dc.onmessage = function (e) {
      lastHeard = Date.now();
      if (e.data === '~') return;
      var m;
      try { m = JSON.parse(e.data); } catch (x) { return; }
      msgFns.forEach(function (fn) { try { fn(m); } catch (x) { /* caller's problem */ } });
    };
    dc.onclose = end;
    pc.addEventListener('connectionstatechange', function () {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') end();
    });
    return {
      peerId: peerId,
      send: function (obj) { if (!ended && dc.readyState === 'open') dc.send(JSON.stringify(obj)); },
      onMessage: function (fn) { msgFns.push(fn); },
      onClose: function (fn) { if (ended) fn(); else closeFns.push(fn); },
      close: end,
      open: function () { return !ended; }
    };
  }

  /** Guest: call a host. Resolves with a channel once the direct line is open. */
  function call(link, o) {
    var box = inbox(link, o.from);
    var sid = randomId();
    var pc = new RTCPeerConnection({ iceServers: STUN });
    var dc = pc.createDataChannel('game', { ordered: true });
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        delete box.waiting[sid];
        try { pc.close(); } catch (e) { /* closed */ }
        reject(err('no-answer', 'The host didn’t answer'));
      }, ANSWER_WAIT_MS);
      dc.onopen = function () {
        clearTimeout(timer);
        resolve(wrap(pc, dc, o.to));
      };
      box.waiting[sid] = function (m) {
        pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch(function () { /* the timer says so */ });
      };
      pc.createOffer()
        .then(function (offer) { return pc.setLocalDescription(offer); })
        .then(function () { return gathered(pc); })
        .then(function () { return link.publish('inbox/' + o.to, { t: 'offer', from: o.from, sid: sid, sdp: pc.localDescription.sdp }); })
        .catch(function () { /* the timer says so */ });
    });
  }

  /** Host: answer every call that comes in. onChannel(channel, fromId) for each. Returns stop(). */
  function answerCalls(link, me, onChannel) {
    var box = inbox(link, me);
    var stopped = false;
    box.onOffer = function (m) {
      if (stopped || !m.from || !m.sid || !m.sdp) return;
      var pc = new RTCPeerConnection({ iceServers: STUN });
      var opened = false;
      pc.ondatachannel = function (e) {
        var dc = e.channel;
        var ready = function () {
          opened = true;
          if (!stopped) onChannel(wrap(pc, dc, m.from), m.from); else pc.close();
        };
        if (dc.readyState === 'open') ready();
        else dc.onopen = ready;
      };
      pc.setRemoteDescription({ type: 'offer', sdp: m.sdp })
        .then(function () { return pc.createAnswer(); })
        .then(function (a) { return pc.setLocalDescription(a); })
        .then(function () { return gathered(pc); })
        .then(function () { return link.publish('inbox/' + m.from, { t: 'answer', sid: m.sid, sdp: pc.localDescription.sdp }); })
        .catch(function () { try { pc.close(); } catch (e) { /* closed */ } });
      // A call that never got through (the guest gave up): let it go.
      setTimeout(function () { if (!opened) { try { pc.close(); } catch (e) { /* closed */ } } }, ANSWER_WAIT_MS * 2);
    };
    return function () { stopped = true; box.onOffer = null; };
  }

  TenK.Net = {
    available: available,
    networkKey: networkKey,
    deriveKeys: deriveKeys,
    connect: connect,
    call: call,
    answerCalls: answerCalls,
    seal: seal,
    open: open,
    // The packet code, for tests/run.js.
    _mqtt: {
      encodeLength: encodeLength,
      decodeLength: decodeLength,
      encodeConnect: encodeConnect,
      encodeSubscribe: encodeSubscribe,
      encodeUnsubscribe: encodeUnsubscribe,
      encodePublish: encodePublish,
      Parser: Parser,
      topicMatches: topicMatches
    }
  };
})(window.TenK = window.TenK || {});
