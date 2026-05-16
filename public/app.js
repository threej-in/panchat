const state = {
  socket: null,
  clientId: null,
  roomId: null,
  name: null,
  keyPair: null,
  ownPublicKey: null,
  peers: new Map(),
  currentAd: null,
  impressionSeen: new Set()
};

const elements = {
  joinForm: document.querySelector("#joinForm"),
  nameInput: document.querySelector("#nameInput"),
  roomInput: document.querySelector("#roomInput"),
  messageForm: document.querySelector("#messageForm"),
  messageInput: document.querySelector("#messageInput"),
  sendButton: document.querySelector("#sendButton"),
  messages: document.querySelector("#messages"),
  status: document.querySelector("#status"),
  roomTitle: document.querySelector("#roomTitle"),
  peers: document.querySelector("#peers"),
  peerCount: document.querySelector("#peerCount"),
  nodeId: document.querySelector("#nodeId"),
  wallet: document.querySelector("#wallet"),
  impressions: document.querySelector("#impressions"),
  earnings: document.querySelector("#earnings"),
  adTitle: document.querySelector("#adTitle"),
  adBody: document.querySelector("#adBody"),
  adLink: document.querySelector("#adLink")
};

connect();

elements.joinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await ensureKeys();

  state.name = elements.nameInput.value.trim() || "Anonymous";
  state.roomId = elements.roomInput.value.trim() || "lobby";
  state.peers.clear();

  send("join", {
    name: state.name,
    roomId: state.roomId,
    publicKey: state.ownPublicKey
  });
});

elements.messageForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = elements.messageInput.value.trim();
  if (!text || state.peers.size === 0) return;

  const recipients = {};
  for (const peer of state.peers.values()) {
    if (!peer.publicKey) continue;
    recipients[peer.id] = await encryptForPeer(peer.publicKey, text);
  }

  if (Object.keys(recipients).length === 0) {
    addSystemMessage("No peers with encryption keys are available yet.");
    return;
  }

  send("ciphertext", { recipients });
  addMessage({ fromName: state.name, text, mine: true, createdAt: Date.now() });
  elements.messageInput.value = "";
});

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  state.socket = new WebSocket(`${protocol}//${location.host}`);
  setStatus("Connecting", false);

  state.socket.addEventListener("open", () => setStatus("Connected", true));
  state.socket.addEventListener("close", () => {
    setStatus("Disconnected. Reconnecting", false);
    elements.messageInput.disabled = true;
    elements.sendButton.disabled = true;
    setTimeout(connect, 1200);
  });
  state.socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    handleServerEvent(message.type, message.payload);
  });
}

async function handleServerEvent(type, payload) {
  switch (type) {
    case "hello":
      state.clientId = payload.clientId;
      renderNode(payload.node);
      renderAd(payload.ad);
      break;
    case "joined":
      state.clientId = payload.clientId;
      state.roomId = payload.roomId;
      state.peers = new Map(payload.peers.filter((peer) => peer.id !== state.clientId).map((peer) => [peer.id, peer]));
      renderNode(payload.node);
      renderPeers();
      elements.roomTitle.textContent = payload.roomId;
      elements.messageInput.disabled = false;
      elements.sendButton.disabled = state.peers.size === 0;
      addSystemMessage(`Joined ${payload.roomId}. ${state.peers.size} peer(s) online.`);
      break;
    case "peer-joined":
      state.peers.set(payload.id, payload);
      renderPeers();
      elements.sendButton.disabled = false;
      addSystemMessage(`${payload.name} joined.`);
      break;
    case "peer-left":
      state.peers.delete(payload.id);
      renderPeers();
      elements.sendButton.disabled = state.peers.size === 0;
      addSystemMessage(`${payload.name} left.`);
      break;
    case "ciphertext":
      await receiveCiphertext(payload);
      break;
    case "ad":
      renderAd(payload.ad);
      break;
    case "ad-credit":
      elements.impressions.textContent = payload.totalImpressions;
      elements.earnings.textContent = payload.estimatedEarnings.toFixed(6);
      break;
    case "error":
      addSystemMessage(payload.message);
      break;
  }
}

async function ensureKeys() {
  if (state.keyPair) return;
  state.keyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey"]
  );
  const rawPublicKey = await crypto.subtle.exportKey("raw", state.keyPair.publicKey);
  state.ownPublicKey = toBase64(rawPublicKey);
}

async function encryptForPeer(peerPublicKey, text) {
  const sharedKey = await deriveSharedKey(peerPublicKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(text);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sharedKey, encoded);
  return {
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertext)
  };
}

async function receiveCiphertext(packet) {
  const encrypted = packet.recipients?.[state.clientId];
  if (!encrypted) return;

  try {
    const peer = state.peers.get(packet.from);
    const sharedKey = await deriveSharedKey(peer.publicKey);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(encrypted.iv) },
      sharedKey,
      fromBase64(encrypted.ciphertext)
    );
    addMessage({
      fromName: packet.fromName,
      text: new TextDecoder().decode(plaintext),
      mine: false,
      createdAt: packet.createdAt
    });
  } catch {
    addSystemMessage("Could not decrypt a message from this peer.");
  }
}

async function deriveSharedKey(peerPublicKey) {
  const publicKey = await crypto.subtle.importKey(
    "raw",
    fromBase64(peerPublicKey),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  return crypto.subtle.deriveKey(
    { name: "ECDH", public: publicKey },
    state.keyPair.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function renderNode(node) {
  elements.nodeId.textContent = node.nodeId;
  elements.wallet.textContent = node.operatorWallet;
  elements.impressions.textContent = node.totalImpressions ?? 0;
  elements.earnings.textContent = Number(node.estimatedEarnings ?? 0).toFixed(6);
}

function renderPeers() {
  elements.peerCount.textContent = state.peers.size;
  elements.peers.replaceChildren(
    ...[...state.peers.values()].map((peer) => {
      const item = document.createElement("li");
      item.textContent = peer.name;
      return item;
    })
  );
}

function renderAd(ad) {
  if (!ad) return;
  state.currentAd = ad;
  elements.adTitle.textContent = ad.title;
  elements.adBody.textContent = ad.body;
  elements.adLink.textContent = ad.cta;
  elements.adLink.href = ad.url;

  if (!state.impressionSeen.has(ad.id)) {
    state.impressionSeen.add(ad.id);
    setTimeout(() => send("ad-impression", { adId: ad.id }), 900);
  }
}

function addMessage({ fromName, text, mine, createdAt }) {
  const article = document.createElement("article");
  article.className = `message${mine ? " mine" : ""}`;
  article.innerHTML = `
    <strong></strong>
    <p></p>
    <time></time>
  `;
  article.querySelector("strong").textContent = fromName;
  article.querySelector("p").textContent = text;
  article.querySelector("time").textContent = new Date(createdAt).toLocaleTimeString();
  elements.messages.append(article);
  elements.messages.scrollTop = elements.messages.scrollHeight;
}

function addSystemMessage(text) {
  const item = document.createElement("div");
  item.className = "system-message";
  item.textContent = text;
  elements.messages.append(item);
  elements.messages.scrollTop = elements.messages.scrollHeight;
}

function send(type, payload) {
  if (state.socket?.readyState === WebSocket.OPEN) {
    state.socket.send(JSON.stringify({ type, payload }));
  }
}

function setStatus(text, ready) {
  elements.status.textContent = text;
  elements.status.classList.toggle("ready", ready);
}

function toBase64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
