# Firebase Realtime Database integration

The pure match rules remain in `rules.js`. `firebase-sync.js` stores only the match metadata and ordered action log, then calls `replay()` to derive the current score on every listener update.

## Database access model

- Spectators can read a match by its ID.
- Only the Google-authenticated Firebase user recorded as `ownerUid` can create or change that match.
- The database rules are in `database.rules.json`; `firebase.json` points the Firebase CLI at that rules file.
- Do not use test mode or public write access for a match database.

## Connect after creating the Firebase project

1. Register a Web app in Firebase Project settings and create a Realtime Database in the Singapore region (`asia-southeast1`) for users in Taiwan.
2. Enable Google sign-in in Firebase Authentication.
3. Copy `firebase-config.example.js` to `firebase-config.js` and fill in the Web app config, including the exact `databaseURL` shown by the console.
4. Install/use the Firebase CLI, select the Firebase project for this folder, and deploy only the database rules with `firebase deploy --only database`.
5. Serve the files over HTTP(S); ES modules and Firebase Auth popups do not work reliably from `file://` URLs.

The Web app config identifies the project; it is not an Admin SDK credential. Never put a service account key or Admin SDK private key in browser files.

## Sync API

`firebase-sync.js` exports:

- `signInEditor(config)` / `signOutEditor(config)` for the scorekeeper account.
- `createMatch(config, auth, { matchId, teams, firstServer })` to create a match owned by the signed-in user.
- `appendAction(config, auth, matchId, action)` to validate and append one action atomically.
- `undoLastAction(config, auth, matchId)` to remove the last score action while preserving the opening-server event.
- `listenToMatch(config, matchId, onChange, onError)` for live updates; each callback receives the raw match, event log, replayed state, and spectator text.

Stored records live at `/matches/{matchId}`. The `events` object uses integer keys so appends and undo operations can run as Realtime Database transactions without replacing the rules module or caching a second source of score truth.

## Tests

`test.html` tests only `rules.js` and stays usable without a Firebase project, sign-in, or network connection to Firebase. Firebase sync requires a configured project and Google-authenticated match owner before it can connect to a live database.

