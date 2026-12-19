export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Endpoint WebSocket menuju Durable Object global hub
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected Upgrade: websocket", { status: 426 });
      }
      const id = env.BBM_HUB.idFromName("global-bbm-hub");
      const stub = env.BBM_HUB.get(id);
      return stub.fetch(request);
    }

    // Sajikan antarmuka BBM Classic
    return new Response(HTML_PAGE, {
      headers: { "Content-Type": "text/html;charset=UTF-8" },
    });
  },
};

// Durable Object untuk mengelola sesi online, routing pesan antar PIN, D/R receipt, dan PING!!!
export class BbmHub {
  constructor(state, env) {
    this.state = state;
    this.sessions = new Map(); // pin -> { ws, name, status }
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    server.accept();
    let currentPin = null;

    server.addEventListener("message", async (event) => {
      try {
        const data = JSON.parse(event.data);

        // 1. Registrasi PIN saat user online
        if (data.type === "register") {
          currentPin = data.pin.toUpperCase();
          this.sessions.set(currentPin, {
            ws: server,
            name: data.name || "Pengguna BBM",
            status: data.status || "Tersedia",
          });
          this.broadcastOnlineList();
          return;
        }

        // 2. Cek apakah PIN kontak ada/online
        if (data.type === "lookup") {
          const targetPin = (data.targetPin || "").toUpperCase();
          const target = this.sessions.get(targetPin);
          server.send(
            JSON.stringify({
              type: "lookup_result",
              pin: targetPin,
              online: Boolean(target),
              name: target ? target.name : null,
              status: target ? target.status : "Offline / Belum terdaftar",
            })
          );
          return;
        }

        // 3. Update Status (Pembaruan)
        if (data.type === "status_update") {
          if (currentPin && this.sessions.has(currentPin)) {
            this.sessions.get(currentPin).status = data.status;
          }
          this.broadcastAll({
            type: "status_feed",
            pin: currentPin,
            name: data.name,
            status: data.status,
            time: Date.now(),
          });
          this.broadcastOnlineList();
          return;
        }

        // 4. Kirim Pesan atau PING!!! ke PIN tujuan
        if (data.type === "chat" || data.type === "ping") {
          const toPin = (data.to || "").toUpperCase();
          const target = this.sessions.get(toPin);

          if (target) {
            target.ws.send(
              JSON.stringify({
                type: data.type,
                msgId: data.msgId,
                from: currentPin,
                fromName: data.fromName,
                text: data.text,
                time: data.time,
              })
            );
            // Kirim konfirmasi Delivered (D) ke pengirim
            if (data.type === "chat") {
              server.send(
                JSON.stringify({
                  type: "receipt",
                  msgId: data.msgId,
                  status: "D",
                  from: toPin,
                })
              );
            }
          } else {
            server.send(
              JSON.stringify({
                type: "system_notice",
                text: `PIN ${toPin} sedang offline. Pesan tidak dapat dikirim saat ini.`,
              })
            );
          }
          return;
        }

        // 5. Konfirmasi Read (R)
        if (data.type === "read_receipt") {
          const toPin = (data.to || "").toUpperCase();
          const target = this.sessions.get(toPin);
          if (target) {
            target.ws.send(
              JSON.stringify({
                type: "receipt",
                msgId: data.msgId,
                status: "R",
                from: currentPin,
              })
            );
          }
          return;
        }
      } catch (err) {
        server.send(JSON.stringify({ type: "error", message: "Format pesan tidak valid" }));
      }
    });

    server.addEventListener("close", () => {
      if (currentPin) {
        this.sessions.delete(currentPin);
        this.broadcastOnlineList();
      }
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastOnlineList() {
    const users = [];
    for (const [pin, info] of this.sessions.entries()) {
      users.push({ pin, name: info.name, status: info.status });
    }
    this.broadcastAll({ type: "online_list", users });
  }

  broadcastAll(payload) {
    const msg = JSON.stringify(payload);
    for (const info of this.sessions.values()) {
      try {
        info.ws.send(msg);
      } catch (_) {}
    }
  }
}

const HTML_PAGE = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BBM Classic Private Webchat</title>
<style>
  :root {
    --bb-blue: #0073a8;
    --bb-dark: #102a38;
    --bb-bg: #eef2f5;
    --bb-border: #cfd8df;
    --bubble-me: #d9f1ff;
    --bubble-them: #ffffff;
    --ping-red: #d93025;
  }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: #1c2833; display: flex; justify-content: center; align-items: center; height: 100vh; }
  .app { width: 100%; max-width: 440px; height: 100vh; max-height: 760px; background: var(--bb-bg); display: flex; flex-direction: column; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.45); position: relative; }
  .app.shake { animation: shake 0.45s cubic-bezier(.36,.07,.19,.97) both; }
  @keyframes shake {
    10%, 90% { transform: translate3d(-4px, 0, 0); }
    20%, 80% { transform: translate3d(6px, 0, 0); }
    30%, 50%, 70% { transform: translate3d(-8px, 0, 0); }
    40%, 60% { transform: translate3d(8px, 0, 0); }
  }
  .header { background: linear-gradient(180deg, #0088c7 0%, #005f8c 100%); color: white; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; }
  .header h1 { margin: 0; font-size: 16px; letter-spacing: 0.3px; }
  .pin-badge { font-size: 11px; background: rgba(255,255,255,0.2); padding: 3px 8px; border-radius: 12px; cursor: pointer; }
  .tabs { display: flex; background: var(--bb-dark); }
  .tab { flex: 1; text-align: center; padding: 10px 4px; color: #a7c0cd; font-size: 12px; font-weight: 600; cursor: pointer; border-bottom: 3px solid transparent; }
  .tab.active { color: #fff; border-bottom-color: #00a8f3; background: rgba(255,255,255,0.06); }
  .content { flex: 1; overflow-y: auto; padding: 12px; display: none; flex-direction: column; gap: 10px; }
  .content.active { display: flex; }
  .card { background: #fff; border: 1px solid var(--bb-border); border-radius: 8px; padding: 10px 12px; }
  .row { display: flex; gap: 8px; align-items: center; }
  input[type="text"] { flex: 1; padding: 9px 10px; border: 1px solid #b8c4cc; border-radius: 6px; font-size: 14px; outline: none; }
  button { background: var(--bb-blue); color: #fff; border: none; padding: 9px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 13px; }
  button.ping-btn { background: var(--ping-red); }
  button.secondary { background: #546e7a; }
  .contact-item { background: #fff; border: 1px solid var(--bb-border); border-radius: 8px; padding: 10px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; }
  .contact-item:hover { background: #f0f8fc; }
  .contact-name { font-weight: 700; font-size: 14px; color: #1b2a34; }
  .contact-sub { font-size: 12px; color: #607d8b; margin-top: 2px; }
  .online-dot { width: 9px; height: 9px; border-radius: 50%; background: #4caf50; display: inline-block; margin-right: 5px; }
  .offline-dot { width: 9px; height: 9px; border-radius: 50%; background: #90a4ae; display: inline-block; margin-right: 5px; }
  .chat-messages { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-bottom: 6px; }
  .msg { max-width: 82%; padding: 8px 10px; border-radius: 8px; font-size: 13.5px; line-height: 1.35; border: 1px solid var(--bb-border); }
  .msg.me { align-self: flex-end; background: var(--bubble-me); border-color: #a9d9f5; }
  .msg.them { align-self: flex-start; background: var(--bubble-them); }
  .msg.ping { align-self: center; background: #fdecea; border-color: #f5c6cb; color: var(--ping-red); font-weight: 800; letter-spacing: 0.5px; }
  .meta { font-size: 10px; color: #546e7a; text-align: right; margin-top: 3px; display: flex; justify-content: flex-end; gap: 4px; align-items: center; }
  .dr { font-weight: 800; padding: 0 3px; border-radius: 3px; }
  .dr.D { background: #b0bec5; color: #263238; }
  .dr.R { background: #0073a8; color: #fff; }
  .composer { display: flex; gap: 6px; padding: 8px; background: #fff; border-top: 1px solid var(--bb-border); }
  .setup-overlay { position: absolute; inset: 0; background: rgba(16,42,56,0.96); color: #fff; display: flex; flex-direction: column; justify-content: center; padding: 24px; gap: 14px; z-index: 20; }
  .setup-overlay.hidden { display: none; }
</style>
</head>
<body>
<div class="app" id="app">
  <div class="setup-overlay" id="setupOverlay">
    <h2 style="margin:0;">BBM Classic Private</h2>
    <p style="margin:0; font-size:13px; color:#cfd8dc;">Masukkan nama tampilan untuk membuat PIN 8 karakter unik Anda.</p>
    <input type="text" id="setupName" placeholder="Nama Tampilan (misal: Budi)" />
    <input type="text" id="setupStatus" placeholder="Status Awal (misal: Aktif di BBM)" />
    <button onclick="saveProfile()">Mulai & Dapatkan PIN</button>
  </div>

  <div class="header">
    <div>
      <h1>BBM Classic</h1>
      <div style="font-size:11px; opacity:0.85;" id="connStatus">Menghubungkan...</div>
    </div>
    <div class="pin-badge" id="myPinBadge" onclick="copyPin()" title="Klik untuk salin PIN">PIN: --------</div>
  </div>

  <div class="tabs">
    <div class="tab active" onclick="switchTab('contacts')">Kontak</div>
    <div class="tab" onclick="switchTab('chat')" id="chatTabLabel">Obrolan</div>
    <div class="tab" onclick="switchTab('updates')">Pembaruan</div>
  </div>

  <!-- TAB KONTAK -->
  <div class="content active" id="tab-contacts">
    <div class="card">
      <div style="font-size:12px; font-weight:700; margin-bottom:6px;">Tambah Kontak via PIN</div>
      <div class="row">
        <input type="text" id="addPinInput" placeholder="Masukkan 8 karakter PIN" maxlength="8" style="text-transform:uppercase;" />
        <button onclick="addContactByPin()">Tambah</button>
      </div>
    </div>
    <div style="font-size:12px; font-weight:700; color:#455a64;">Daftar Kontak & Online</div>
    <div id="contactsList" style="display:flex; flex-direction:column; gap:8px;"></div>
  </div>

  <!-- TAB CHAT -->
  <div class="content" id="tab-chat" style="padding:0;">
    <div style="background:#dfe8ee; padding:8px 12px; font-size:12px; font-weight:700; color:#263238; border-bottom:1px solid var(--bb-border);" id="activeChatHeader">
      Pilih kontak untuk mulai mengobrol
    </div>
    <div class="chat-messages" id="chatMessages" style="padding:10px 12px;"></div>
    <div class="composer">
      <button class="ping-btn" onclick="sendPing()" title="Kirim PING!!!">PING!</button>
      <input type="text" id="msgInput" placeholder="Tulis pesan..." onkeydown="if(event.key==='Enter') sendMessage()" />
      <button onclick="sendMessage()">Kirim</button>
    </div>
  </div>

  <!-- TAB PEMBARUAN -->
  <div class="content" id="tab-updates">
    <div class="card">
      <div style="font-size:12px; font-weight:700; margin-bottom:6px;">Bagikan Pembaruan Status</div>
      <div class="row">
        <input type="text" id="statusUpdateInput" placeholder="Apa yang sedang Anda pikirkan?" />
        <button onclick="postStatus()">Perbarui</button>
      </div>
    </div>
    <div id="updatesFeed" style="display:flex; flex-direction:column; gap:8px;"></div>
  </div>
</div>

<script>
  let ws;
  let profile = JSON.parse(localStorage.getItem("bbm_profile") || "null");
  let contacts = JSON.parse(localStorage.getItem("bbm_contacts") || "{}");
  let messages = JSON.parse(localStorage.getItem("bbm_messages") || "{}");
  let onlineUsers = {};
  let activePin = null;

  function genPin() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let res = "";
    for (let i = 0; i < 8; i++) res += chars[Math.floor(Math.random() * chars.length)];
    return res;
  }

  function playPingSound() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch (_) {}
  }

  function triggerShake() {
    const app = document.getElementById("app");
    app.classList.remove("shake");
    void app.offsetWidth;
    app.classList.add("shake");
    playPingSound();
  }

  function saveProfile() {
    const name = document.getElementById("setupName").value.trim() || "Pengguna BBM";
    const status = document.getElementById("setupStatus").value.trim() || "Aktif";
    profile = { pin: genPin(), name, status };
    localStorage.setItem("bbm_profile", JSON.stringify(profile));
    document.getElementById("setupOverlay").classList.add("hidden");
    initApp();
  }

  function copyPin() {
    if (!profile) return;
    navigator.clipboard.writeText(profile.pin);
    alert("PIN Anda disalin: " + profile.pin);
  }

  function switchTab(tab) {
    document.querySelectorAll(".tab").forEach((el, i) => {
      el.classList.toggle("active", ["contacts","chat","updates"][i] === tab);
    });
    document.querySelectorAll(".content").forEach(el => el.classList.remove("active"));
    document.getElementById("tab-" + tab).classList.add("active");
    if (tab === "chat" && activePin) markConversationRead(activePin);
  }

  function initApp() {
    if (!profile) return;
    document.getElementById("setupOverlay").classList.add("hidden");
    document.getElementById("myPinBadge").textContent = "PIN: " + profile.pin;
    renderContacts();
    connectWS();
  }

  function connectWS() {
    const proto = location.protocol === "https:" ? "wss://" : "ws://";
    ws = new WebSocket(proto + location.host + "/ws");

    ws.onopen = () => {
      document.getElementById("connStatus").textContent = "Terhubung • " + profile.name;
      ws.send(JSON.stringify({
        type: "register",
        pin: profile.pin,
        name: profile.name,
        status: profile.status
      }));
    };

    ws.onclose = () => {
      document.getElementById("connStatus").textContent = "Terputus, menghubungkan ulang...";
      setTimeout(connectWS, 2500);
    };

    ws.onmessage = (e) => {
      const data = JSON.parse(e.data);

      if (data.type === "online_list") {
        onlineUsers = {};
        data.users.forEach(u => {
          onlineUsers[u.pin] = u;
          if (u.pin !== profile.pin && !contacts[u.pin]) {
            contacts[u.pin] = { pin: u.pin, name: u.name, status: u.status };
          } else if (contacts[u.pin]) {
            contacts[u.pin].name = u.name;
            contacts[u.pin].status = u.status;
          }
        });
        localStorage.setItem("bbm_contacts", JSON.stringify(contacts));
        renderContacts();
      }

      if (data.type === "lookup_result") {
        if (data.online) {
          contacts[data.pin] = { pin: data.pin, name: data.name, status: data.status };
          localStorage.setItem("bbm_contacts", JSON.stringify(contacts));
          renderContacts();
          alert("Kontak ditemukan dan ditambahkan: " + data.name + " (" + data.pin + ")");
        } else {
          alert("PIN " + data.pin + " sedang offline atau belum bergabung.");
        }
      }

      if (data.type === "chat" || data.type === "ping") {
        const from = data.from;
        if (!contacts[from]) {
          contacts[from] = { pin: from, name: data.fromName || from, status: "Online" };
          localStorage.setItem("bbm_contacts", JSON.stringify(contacts));
        }
        if (!messages[from]) messages[from] = [];
        messages[from].push({
          id: data.msgId,
          side: data.type === "ping" ? "ping" : "them",
          text: data.type === "ping" ? "PING!!!" : data.text,
          time: data.time,
        });
        localStorage.setItem("bbm_messages", JSON.stringify(messages));
        if (data.type === "ping") triggerShake();
        if (activePin === from && document.getElementById("tab-chat").classList.contains("active")) {
          renderMessages();
          ws.send(JSON.stringify({ type: "read_receipt", to: from, msgId: data.msgId }));
        } else {
          renderContacts();
        }
      }

      if (data.type === "receipt") {
        const list = messages[data.from] || [];
        const msg = list.find(m => m.id === data.msgId);
        if (msg && msg.status !== "R") {
          msg.status = data.status;
          localStorage.setItem("bbm_messages", JSON.stringify(messages));
          if (activePin === data.from) renderMessages();
        }
      }

      if (data.type === "status_feed") {
        const feed = document.getElementById("updatesFeed");
        const div = document.createElement("div");
        div.className = "card";
        div.innerHTML = '<div class="contact-name">' + data.name + ' <span style="font-weight:400; font-size:11px; color:#607d8b;">(' + data.pin + ')</span></div>' +
                        '<div style="font-size:13px; margin-top:4px;">' + data.status + '</div>';
        feed.prepend(div);
      }
    };
  }

  function addContactByPin() {
    const pin = document.getElementById("addPinInput").value.trim().toUpperCase();
    if (pin.length < 4 || pin === profile.pin) return alert("Masukkan PIN teman yang valid.");
    ws.send(JSON.stringify({ type: "lookup", targetPin: pin }));
    document.getElementById("addPinInput").value = "";
  }

  function renderContacts() {
    const list = document.getElementById("contactsList");
    list.innerHTML = "";
    const keys = Object.keys(contacts);
    if (keys.length === 0) {
      list.innerHTML = '<div class="card" style="font-size:12px; color:#607d8b;">Belum ada kontak. Tambahkan PIN teman atau buka tab lain untuk simulasi.</div>';
      return;
    }
    keys.forEach(pin => {
      const c = contacts[pin];
      const isOnline = Boolean(onlineUsers[pin]);
      const item = document.createElement("div");
      item.className = "contact-item";
      item.onclick = () => openChat(pin);
      item.innerHTML = '<div>' +
        '<div class="contact-name"><span class="' + (isOnline ? 'online-dot' : 'offline-dot') + '"></span>' + c.name + '</div>' +
        '<div class="contact-sub">PIN: ' + pin + ' • ' + (c.status || '') + '</div>' +
        '</div>' +
        '<div style="font-size:11px; color:#0073a8; font-weight:700;">CHAT</div>';
      list.appendChild(item);
    });
  }

  function openChat(pin) {
    activePin = pin;
    const c = contacts[pin];
    document.getElementById("activeChatHeader").textContent = (c ? c.name : pin) + " (" + pin + ")";
    switchTab("chat");
    renderMessages();
    markConversationRead(pin);
  }

  function markConversationRead(pin) {
    const list = messages[pin] || [];
    list.forEach(m => {
      if (m.side === "them" && !m.readSent && ws && ws.readyState === 1) {
        m.readSent = true;
        ws.send(JSON.stringify({ type: "read_receipt", to: pin, msgId: m.id }));
      }
    });
  }

  function renderMessages() {
    const box = document.getElementById("chatMessages");
    box.innerHTML = "";
    if (!activePin) return;
    (messages[activePin] || []).forEach(m => {
      const div = document.createElement("div");
      div.className = "msg " + m.side;
      const t = new Date(m.time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
      let drHtml = "";
      if (m.side === "me") {
        const st = m.status || "...";
        drHtml = '<span class="dr ' + (st === 'D' || st === 'R' ? st : '') + '">' + st + '</span>';
      }
      div.innerHTML = '<div>' + m.text + '</div><div class="meta">' + drHtml + '<span>' + t + '</span></div>';
      box.appendChild(div);
    });
    box.scrollTop = box.scrollHeight;
  }

  function sendMessage() {
    if (!activePin) return alert("Pilih kontak terlebih dahulu.");
    const input = document.getElementById("msgInput");
    const text = input.value.trim();
    if (!text) return;
    const msgId = "m_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    const time = Date.now();
    if (!messages[activePin]) messages[activePin] = [];
    messages[activePin].push({ id: msgId, side: "me", text, time, status: "..." });
    localStorage.setItem("bbm_messages", JSON.stringify(messages));
    renderMessages();
    ws.send(JSON.stringify({ type: "chat", msgId, to: activePin, fromName: profile.name, text, time }));
    input.value = "";
  }

  function sendPing() {
    if (!activePin) return alert("Pilih kontak terlebih dahulu.");
    const msgId = "p_" + Date.now();
    const time = Date.now();
    if (!messages[activePin]) messages[activePin] = [];
    messages[activePin].push({ id: msgId, side: "ping", text: "PING!!!", time });
    localStorage.setItem("bbm_messages", JSON.stringify(messages));
    renderMessages();
    ws.send(JSON.stringify({ type: "ping", msgId, to: activePin, fromName: profile.name, time }));
    triggerShake();
  }

  function postStatus() {
    const input = document.getElementById("statusUpdateInput");
    const status = input.value.trim();
    if (!status) return;
    profile.status = status;
    localStorage.setItem("bbm_profile", JSON.stringify(profile));
    ws.send(JSON.stringify({ type: "status_update", name: profile.name, status }));
    input.value = "";
  }

  initApp();
</script>
</body>
</html>`;
