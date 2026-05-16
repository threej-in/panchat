# Panchat

Panchat is a prototype for a decentralized, end-to-end encrypted chat network where independent node operators can run relay servers and earn revenue by showing advertisements to the clients connected to their node.

The core idea is simple:

- Users connect to any available chat node.
- Messages are encrypted in the browser before they leave the user's device.
- The node relays encrypted packets between peers, but cannot read message contents.
- The node displays its own ad inventory to connected clients.
- Each ad impression is recorded in a local ledger so the node operator can estimate earnings.

This repository currently implements one runnable node and browser client. Multiple operators can run their own copies of the node, configure their own wallet/account identifier, and serve clients independently.

## Features

- End-to-end encrypted chat using browser Web Crypto.
- Room-based chat over WebSockets.
- Public-key exchange between peers.
- Node relay sees ciphertext, public keys, room names, and routing metadata only.
- Static web client served by the same Node.js process.
- Node-local ad inventory.
- Impression tracking for operator earnings.
- Operator stats endpoints for monitoring.

## Project Structure

```text
panchat/
  package.json
  package-lock.json
  server.js
  public/
    index.html
    styles.css
    app.js
```

Important files:

- `server.js` runs the chat relay, serves the web app, serves ads, and records ad impressions.
- `public/app.js` handles browser encryption, WebSocket messaging, ad rendering, and impression reporting.
- `public/index.html` is the chat UI.
- `public/styles.css` contains the app styling.

## How The Chat Works

1. A user opens the node URL in their browser.
2. The browser connects to the node using WebSocket.
3. The node assigns the client a temporary client ID.
4. When the user joins a room, the browser generates an ECDH key pair.
5. The browser sends only its public key to the node.
6. The node shares public keys between clients in the same room.
7. When a user sends a message, the browser encrypts that message separately for each peer.
8. The node receives an encrypted packet and forwards it to the room.
9. Receiving browsers decrypt the message locally.

The server never receives plaintext chat messages.

## Encryption Model

The browser uses:

- `ECDH` with curve `P-256` to derive a shared secret between peers.
- `AES-GCM` with a 256-bit key to encrypt message text.
- A fresh random IV for each encrypted message.

Each outgoing message is encrypted for every recipient using that recipient's public key. The relay receives a packet shaped like:

```json
{
  "type": "ciphertext",
  "payload": {
    "recipients": {
      "client-id": {
        "iv": "base64-value",
        "ciphertext": "base64-value"
      }
    }
  }
}
```

The node can see that a message was sent, who sent it, which room it was routed through, and which client IDs should receive it. It cannot read the message text.

## What The Node Can And Cannot See

The node can see:

- Client connection IDs.
- Display names.
- Room names.
- Public keys.
- Message timestamps.
- Encrypted message payloads.
- Ad impressions.

The node cannot see:

- Plaintext message contents.
- Locally derived shared encryption keys.
- Decrypted message history.

This is an important privacy boundary: the ad system is separate from the encrypted message system.

## How Node Operators Earn From Ads

Each node can show advertisements to clients connected to that node. In this prototype, ad inventory is defined in `server.js`:

```js
const ads = [
  {
    id: "privacy-vpn-001",
    title: "Private VPN",
    body: "Route browsing through audited privacy-first infrastructure.",
    cta: "View offer",
    url: "https://example.com/vpn",
    campaign: "privacy-tools"
  }
];
```

When a client connects:

1. The node sends one ad to the browser.
2. The browser displays the ad in the right-side ad panel.
3. After the ad is visible, the browser reports an `ad-impression` event.
4. The node records the impression in its local ledger.
5. The node updates estimated earnings using the configured impression rate.

The earning formula in this prototype is:

```text
estimated earnings = total impressions * AD_IMPRESSION_RATE
```

For example, if:

```text
AD_IMPRESSION_RATE = 0.0025
total impressions = 10,000
```

Then:

```text
estimated earnings = 25.000000
```

The unit is whatever settlement unit the operator or ad network defines. It could represent USD, tokens, credits, or another payment unit.

## Why This Benefits Node Operators

Node operators provide bandwidth, uptime, and relay infrastructure for users. Ads create a way for operators to be compensated without reading private messages or charging users directly.

Operators benefit because:

- They can run their own relay node.
- They can configure their own operator wallet or account ID.
- They can serve ads to clients connected to their node.
- More connected clients can produce more ad impressions.
- The node records impression activity for later settlement.
- The chat content remains private, so monetization does not require inspecting messages.

In a production network, advertisers or an ad settlement layer would pay operators based on verified impressions, clicks, conversions, or another agreed metric.

## Running The App

Install dependencies:

```powershell
cd D:\node\panchat
npm install
```

Start the node:

```powershell
npm start
```

Open:

```text
http://localhost:8080
```

To test chat:

1. Open `http://localhost:8080` in two browser windows.
2. Join the same room in both windows.
3. Send a message.
4. The server will relay ciphertext while the browser displays decrypted text locally.

## Operator Configuration

Node operators can configure their node using environment variables:

```powershell
$env:PORT="8080"
$env:NODE_ID="mumbai-node-1"
$env:OPERATOR_WALLET="wallet-address-or-account-id"
$env:AD_IMPRESSION_RATE="0.0025"
npm start
```

Variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP and WebSocket port | `8080` |
| `NODE_ID` | Public identifier for this relay node | Random `node-xxxxxx` |
| `OPERATOR_WALLET` | Operator payout account or wallet identifier | `demo-wallet` |
| `AD_IMPRESSION_RATE` | Estimated earning per impression | `0.0025` |

## Monitoring Endpoints

### `GET /api/node`

Returns current node status:

```json
{
  "nodeId": "mumbai-node-1",
  "operatorWallet": "wallet-address-or-account-id",
  "impressionRate": 0.0025,
  "connectedClients": 2,
  "rooms": 1,
  "totalImpressions": 10,
  "estimatedEarnings": 0.025
}
```

### `GET /api/ledger`

Returns recent impression records:

```json
{
  "nodeId": "mumbai-node-1",
  "operatorWallet": "wallet-address-or-account-id",
  "impressionRate": 0.0025,
  "totalImpressions": 10,
  "estimatedEarnings": 0.025,
  "impressions": [
    {
      "id": "impression-id",
      "nodeId": "mumbai-node-1",
      "operatorWallet": "wallet-address-or-account-id",
      "clientId": "client-id",
      "adId": "privacy-vpn-001",
      "campaign": "privacy-tools",
      "earned": 0.0025,
      "createdAt": "2026-05-16T08:52:00.000Z"
    }
  ]
}
```

The current ledger is in memory. Restarting the server clears it.

## WebSocket Events

Client to server:

- `join`: join a room with display name and public key.
- `ciphertext`: send encrypted message payloads for peers.
- `typing`: broadcast typing state.
- `ad-impression`: report that an ad was displayed.
- `request-ad`: request another ad.

Server to client:

- `hello`: initial node metadata, client ID, and ad.
- `joined`: room join confirmation and peer list.
- `peer-joined`: another peer joined the room.
- `peer-left`: another peer left the room.
- `ciphertext`: encrypted message packet from another peer.
- `ad`: ad payload.
- `ad-credit`: updated impression and earning totals.
- `error`: error message.

## Current Prototype Limitations

This is not production-ready yet. The current version is designed to prove the architecture.

Known limitations:

- The impression ledger is stored in memory only.
- Ads are hardcoded in `server.js`.
- There is no advertiser dashboard.
- There is no fraud detection.
- There is no cryptographic signature on ad campaigns.
- There is no payment settlement integration.
- There is no multi-node discovery protocol.
- There is no offline message queue.
- There is no message history.
- There is no account system or long-term identity verification.
- Public keys are trusted on first use and are not authenticated.

## Production Roadmap

To make this network production-grade, the next major pieces should be:

1. Persistent storage for impressions, campaigns, rooms, and node metrics.
2. Signed ad campaign manifests so nodes cannot forge campaign terms.
3. Fraud detection for repeated impressions, fake clients, and bot traffic.
4. Payment settlement to operator wallets.
5. Multi-node discovery so clients can choose nodes by location, uptime, price, or reputation.
6. Authenticated identity keys and safety-number verification for stronger E2E guarantees.
7. Abuse controls, moderation tools for public rooms, and rate limits.
8. User consent and privacy controls for ad personalization.
9. Optional paid ad-free mode.

## Development Commands

Check server syntax:

```powershell
npm run check
```

Start development server:

```powershell
npm run dev
```

## Security Notes

End-to-end encryption protects message contents from the relay node, but it does not hide all metadata. Node operators can still observe connection timing, room names, client IDs, public keys, and encrypted packet routing.

For stronger privacy, a production system should avoid sensitive room names, add authenticated key verification, support disappearing room state, and consider routing through multiple relays.
