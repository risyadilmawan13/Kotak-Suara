# Kotak Suara

Anonymous voting for **Politician Simulator**. Each player votes 1–6 on their phone; only the room creator can reveal the tally.

The room runs on the creator's phone. Other phones connect to it directly (peer-to-peer via [PeerJS](https://peerjs.com)). No server stores any votes.

## Files

| File | What it is | Edit? |
|---|---|---|
| `index.html` | Page layout | Rarely |
| `css/style.css` | Colors, fonts, sizes | For look changes |
| `js/config.js` | Settings: max players, room codes | **Yes, this is where settings live** |
| `js/ui.js` | Drawing the screens | For UI changes |
| `js/app.js` | Room logic: create/join, votes, reveal, reconnects | Carefully |
| `netlify/functions/turn.mjs` | Hands the TURN relay settings to the app | Rarely |
| `netlify.toml` | Netlify settings (no build step, functions folder) | No |
| `vendor/` | Third-party libraries (PeerJS, QR code) | No |

## TURN relay (recommended)

Phones on mobile data often can't connect directly; a TURN relay (e.g. Metered) fixes that.
The relay username and password are **not** in the code. Set them in Netlify:

**Project configuration → Environment variables**

| Variable | Value |
|---|---|
| `TURN_USERNAME` | relay username |
| `TURN_CREDENTIAL` | relay password |
| `TURN_HOST` | optional, default `global.relay.metered.ca` |
| `ALLOWED_ORIGINS` | optional, other sites allowed to use the relay, e.g. `https://you.github.io` |

Redeploy after changing them. If they're missing (or the site is opened outside Netlify), the app still works with a free shared fallback relay.

Note: the phone still receives the credentials while connecting, so they aren't secret from someone inspecting the browser. They are kept out of the public repository and the page source. With a free relay account, turn off paid overages so the worst case is the relay pausing for the month.

## Running locally

This uses JavaScript modules, which browsers block on `file://`. Don't double-click `index.html`; serve the folder instead, e.g.:

```
python3 -m http.server 8080
```

then open `http://localhost:8080`. (VS Code's "Live Server" extension also works.)

## Deploying

Commit the whole folder (keeping the subfolders) to GitHub. GitHub Pages and Netlify publish it automatically.
