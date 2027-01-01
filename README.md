# Tipan

A small, quiet notes app. The same code runs as a Windows app and as a static website.

## Where notes live

- **Windows app:** plain `.md` files in `Documents/Tipan`. Change the folder in Settings. Point it at a OneDrive folder to sync.
- **Website:** IndexedDB in that one browser. No account, no server, no sync. Use Settings > Save backup.

Projects and subjects are folders: `Project/Subject/Page.md`.

## Ship an update

1. Raise `version` in `package.json`.
2. Push to `main`.

GitHub Actions builds and signs the installer and keeps it as a release in this private repository.

3. Run `scripts/publish.sh`. It copies only the installer and `latest.json` to the public `tipan-releases` repository. No source code goes there.

Installed apps read `latest.json` there at launch and every three hours, download the installer in the background, then show a restart button. This needs the repository secret `TAURI_SIGNING_PRIVATE_KEY`. Keep a copy of that key: without it, installed apps can't be updated. Never commit it.

## Put it on Netlify or Vercel

- **Netlify, no build:** unzip `tipan-web.zip` and drag the folder onto https://app.netlify.com/drop
- **Vercel:** push this folder to GitHub and import it. Framework: Vite. Output: `dist`.

## Develop

    npm install
    npm run dev              # browser, http://localhost:1420
    npm run desktop          # Windows app with live reload (needs Rust)
    npm run desktop:build    # installer in src-tauri/target/release/bundle/nsis

Tests: `cargo test` in `src-tauri`; `npx vite preview --port 5200` then `python3 tests/app.py` (Playwright).

## Code map

- `src/main.js`: notes, sidebar, search, menus
- `src/editor.js`: TipTap editor, images, tags and links
- `src/storage.js`: desktop and browser storage behind one interface
- `src/text.js`: titles, file names, Markdown tidying
- `src-tauri/src/notes.rs`: file access, limited to the notes folder
