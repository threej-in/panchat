import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const port = Number(process.env.PORT || 8080);

const nodeConfig = {
  nodeId: process.env.NODE_ID || `node-${Math.random().toString(36).slice(2, 8)}`,
  operatorWallet: process.env.OPERATOR_WALLET || "demo-wallet",
  impressionRate: Number(process.env.AD_IMPRESSION_RATE || 0.0025)
};

const ads = [
  {
    id: "privacy-vpn-001",
    title: "Private VPN",
    body: "Route browsing through audited privacy-first infrastructure.",
    cta: "View offer",
    url: "https://example.com/vpn",
    campaign: "privacy-tools"
  },
  {
    id: "dev-cloud-002",
    title: "Edge Compute",
    body: "Deploy lightweight services close to your users.",
    cta: "Try nodes",
    url: "https://example.com/cloud",
    campaign: "infra"
  },
  {
    id: "hardware-key-003",
    title: "Security Key",
    body: "Protect account logins with hardware-backed authentication.",
    cta: "Learn more",
    url: "https://example.com/key",
    campaign: "security"
  }
];

const clients = new Map();
const rooms = new Map();
const impressions = [];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const server = createServer(async (req, res) => {
  if (req.url === "/api/node") {
    sendJson(res, {
      ...nodeConfig,
      connectedClients: clients.size,
      rooms: rooms.size,
      totalImpressions: impressions.length,
      estimatedEarnings: getEstimatedEarnings()
    });
    return;
  }

  if (req.url === "/api/ledger") {
    sendJson(res, {
      nodeId: nodeConfig.nodeId,
      operatorWallet: nodeConfig.operatorWallet,
      impressionRate: nodeConfig.impressionRate,
      totalImpressions: impressions.length,
      estimatedEarnings: getEstimatedEarnings(),
      impressions: impressions.slice(-100)
    });
    return;
  }

  const safePath = getSafePublicPath(req.url || "/");
  if (!safePath) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const file = await readFile(safePath);
    res.writeHead(200, {
      "content-type": mimeTypes[extname(safePath)] || "application/octet-stream"
    });
    res.end(file);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

const wss = new WebSocketServer({ server });

wss.on("connection", (socket) => {
  const id = randomUUID();
  const client = {
    id,
    socket,
    roomId: null,
    name: "Anonymous",
    publicKey: null,
    joinedAt: Date.now()
  };
  clients.set(id, client);

  send(socket, "hello", {
    clientId: id,
    node: nodeConfig,
    ad: pickAd()
  });

  socket.on("message", (raw) => {
    let event;
    try {
      event = JSON.parse(raw.toString());
    } catch {
      send(socket, "error", { message: "Invalid JSON message" });
      return;
    }

    handleEvent(client, event);
  });

  socket.on("close", () => {
    leaveRoom(client);
    clients.delete(id);
  });
});

server.listen(port, () => {
  console.log(`Panchat node ${nodeConfig.nodeId} listening on http://localhost:${port}`);
});

function handleEvent(client, event) {
  switch (event.type) {
    case "join":
      joinRoom(client, event.payload);
      break;
    case "ciphertext":
      relayCiphertext(client, event.payload);
      break;
    case "typing":
      broadcastToRoom(client.roomId, "typing", {
        from: client.id,
        name: client.name,
        typing: Boolean(event.payload?.typing)
      }, client.id);
      break;
    case "ad-impression":
      recordImpression(client, event.payload);
      break;
    case "request-ad":
      send(client.socket, "ad", { ad: pickAd() });
      break;
    default:
      send(client.socket, "error", { message: `Unknown event type: ${event.type}` });
  }
}

function joinRoom(client, payload = {}) {
  const roomId = String(payload.roomId || "lobby").trim().slice(0, 64) || "lobby";
  const name = String(payload.name || "Anonymous").trim().slice(0, 40) || "Anonymous";
  const publicKey = String(payload.publicKey || "");

  leaveRoom(client);
  client.roomId = roomId;
  client.name = name;
  client.publicKey = publicKey;

  if (!rooms.has(roomId)) {
    rooms.set(roomId, new Set());
  }
  rooms.get(roomId).add(client.id);

  const peers = getRoomClients(roomId).map((peer) => ({
    id: peer.id,
    name: peer.name,
    publicKey: peer.publicKey
  }));

  send(client.socket, "joined", {
    roomId,
    clientId: client.id,
    peers,
    node: {
      ...nodeConfig,
      connectedClients: clients.size,
      totalImpressions: impressions.length,
      estimatedEarnings: getEstimatedEarnings()
    }
  });

  broadcastToRoom(roomId, "peer-joined", {
    id: client.id,
    name: client.name,
    publicKey: client.publicKey
  }, client.id);
}

function leaveRoom(client) {
  if (!client.roomId || !rooms.has(client.roomId)) return;
  const roomId = client.roomId;
  rooms.get(roomId).delete(client.id);
  if (rooms.get(roomId).size === 0) {
    rooms.delete(roomId);
  } else {
    broadcastToRoom(roomId, "peer-left", { id: client.id, name: client.name }, client.id);
  }
  client.roomId = null;
}

function relayCiphertext(client, payload = {}) {
  if (!client.roomId) {
    send(client.socket, "error", { message: "Join a room before sending messages" });
    return;
  }

  const packet = {
    id: randomUUID(),
    from: client.id,
    fromName: client.name,
    createdAt: Date.now(),
    recipients: payload.recipients || {},
    preview: "E2E encrypted message"
  };

  broadcastToRoom(client.roomId, "ciphertext", packet, client.id);
}

function recordImpression(client, payload = {}) {
  const ad = ads.find((item) => item.id === payload.adId);
  if (!ad) {
    send(client.socket, "error", { message: "Unknown ad impression" });
    return;
  }

  const record = {
    id: randomUUID(),
    nodeId: nodeConfig.nodeId,
    operatorWallet: nodeConfig.operatorWallet,
    clientId: client.id,
    adId: ad.id,
    campaign: ad.campaign,
    earned: nodeConfig.impressionRate,
    createdAt: new Date().toISOString()
  };
  impressions.push(record);

  send(client.socket, "ad-credit", {
    earned: record.earned,
    totalImpressions: impressions.length,
    estimatedEarnings: getEstimatedEarnings()
  });
}

function broadcastToRoom(roomId, type, payload, exceptId = null) {
  if (!roomId || !rooms.has(roomId)) return;
  for (const id of rooms.get(roomId)) {
    if (id === exceptId) continue;
    const peer = clients.get(id);
    if (peer?.socket.readyState === WebSocket.OPEN) {
      send(peer.socket, type, payload);
    }
  }
}

function getRoomClients(roomId) {
  return [...(rooms.get(roomId) || [])].map((id) => clients.get(id)).filter(Boolean);
}

function send(socket, type, payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type, payload }));
  }
}

function sendJson(res, value) {
  res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value, null, 2));
}

function pickAd() {
  return ads[Math.floor(Math.random() * ads.length)];
}

function getEstimatedEarnings() {
  return Number((impressions.length * nodeConfig.impressionRate).toFixed(6));
}

function getSafePublicPath(url) {
  const pathname = new URL(url, "http://localhost").pathname;
  const requested = pathname === "/" ? "/index.html" : pathname;
  const safePath = normalize(join(publicDir, requested));
  return safePath.startsWith(publicDir) ? safePath : null;
}
