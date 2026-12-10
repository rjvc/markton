# Security

## Reporting a vulnerability

If you find a vulnerability in Markton, **please don't open a public issue**. Use GitHub's private reporting instead: in the repository, go to **Security → Report a vulnerability**. Tell us what you found, how to reproduce it (steps, requests, sample files) and which version or commit you used. We'll reply there. Once there is a fix, we'll agree with you on when and how it goes public, and credit you if you want.

What matters most:

- reading or changing an encrypted note without the passphrase;
- making the app show, without a warning, one note's file in place of another's, or an old version the device should recognise;
- an encrypted note's text leaving the browser (to the server, the history, the backups, the drafts or the cache);
- the usual flaws in authentication, sessions, the API and MCP.

What's listed below under "What it doesn't protect" is known and doesn't need reporting, unless you find a way around it.

## Encrypted notes: the threat model

Encrypted notes (see "Encrypted notes" in the [README](README.md), which also describes the file format) are built to hold up against **a server you don't trust**: someone else's server, a host that could be broken into, or the data files and backups in other people's hands. The passphrase and the text only ever exist in the browser. The server stores and serves the encrypted file and validates its header, which is public.

The attackers we consider:

- **anyone with the files**: the server's disk, a ZIP backup, the git backup repository, a copy of the data folder;
- **the server**, or whoever controls it: it can read, keep, swap, restore, delete and rename the files it stores, and answer the browser with anything it likes;
- **agents** using the API and MCP, with a read or write token.

### What it protects

- **The note's text and properties.** Without the passphrase nobody can read them: not the server, not whoever has the backups. The cipher is AES-256-GCM, with a 256-bit key derived from the passphrase by PBKDF2-HMAC-SHA256 with 600,000 iterations and a random salt per note.
- **Integrity.** Any change to the file (body, IV, salt, iterations, path or counter) stops the note from opening. Nobody can change the text, or add to it, without the passphrase.
- **Swapping files between version 2 notes.** The note's path is part of the authenticated data, so one note's version 2 file won't open in place of another's, even if both use the same passphrase (or even the same key). Instead of showing the other note's text, the app says "This file doesn't belong to this note (it may have been swapped or moved outside Markton)". (Version 1 files don't say which note they belong to: see "What it doesn't protect".)
- **Swaps during the app's own moves.** Renaming or moving a note or a folder, or restoring from the trash to a different place, makes the app encrypt the notes again for their new paths, from a list the server sends. The app doesn't take that list as it comes. From what you asked for, it works out the expected pair for each note: where it comes from and where it goes. On a restore, the destination can only be the one you asked for or "… (restaurado)" (the suffix Markton adds when the name is taken), and only if no note with that name exists yet. It then requires that each file:
  - belongs to that note (decrypting it with the note's path authenticates it);
  - appears only once;
  - is not older than the version the device has seen;
  - is not version 1.

  The app refuses such a request for a note it doesn't know is encrypted. If anything doesn't match, nothing changes.
- **A move is all or nothing if the server fails halfway.** Whatever was half done is undone before the server replies. If the process dies halfway (a restart, running out of memory), each move has its own journal, and the server undoes any journalled move when it starts. Backup copies of the old files (`.cifra-*.bak`) left without a journal are never deleted, only reported in the log. After a power cut or an operating system crash there is no guarantee, because the files aren't forced to disk (`fsync`).
- **Rollback to an old version, on a device that has seen a newer one.** Every save carries an authenticated counter that goes up. For each note, the device keeps the highest counter it has seen (in the browser's `localStorage`). When it opens a version with a lower counter, it warns "This version is older than the last one this device opened". It only stores authenticated counters, from files it decrypted or encrypted itself:
  - A number the server states in a `409` doesn't count. The app fetches the server's version, decrypts it and only then records its counter.
  - When the server says a note was renamed, the counter doesn't move with the note, and it isn't deleted from the old path either.

  A note the device has seen in version 2 that arrives in version 1 is **refused**, with "Open anyway".
- **An encrypted note that arrives as plain text**, on a device that has seen it encrypted, opens with a strong warning ("This note was encrypted on this device and arrived as plain text") until you confirm that you decrypted it yourself. The server can put plain text in place of an encrypted note. It doesn't know what was there, but it can put in something plausible. The warning is there so you don't write a secret into it believing it is still encrypted.
- **The text never leaves the browser.** It isn't in the requests to the server, the history, the trash, the backups, the local drafts or the offline copy: all of these only hold the encrypted file. Agents using the API and MCP can't read or change encrypted notes.
- **An honest server doesn't undermine the app's guarantees.** It refuses:
  - plain text over an encrypted note;
  - an encrypted file meant for another path;
  - a counter that doesn't go up;
  - a version 2 note going back to version 1.

  A dishonest server can stop doing this, which is why the checks that count are the ones in the browser.

### What it doesn't protect

- **Metadata.** The note's name and folder, the file's size (which hints at the text's length) and the modification dates are visible, on the server and in the backups. The file header holds the path and the save number, and the history shows when there were versions. Folder and note names aren't encrypted, and neither are attachments, which is why the app won't attach files to an encrypted note.
- **Deletion.** The server can delete an encrypted note, or **a whole folder** with everything in it, or simply stop serving them. The app can't tell a deleted note from one that never existed. Your only defence is your own backups, kept off the server.
- **Renames and moves outside Markton.** The server can move a note's file. It then won't open at the new path (with the message above), but nothing stops the move.
- **Rollback on a new device**: a different browser, a private window, or after the browser's data was cleared. The device has nothing to compare against, so an old version opens without a warning. For the same reason, the server can show different versions to different devices, and each device only notices a rollback relative to what it has seen itself.
- **Rollback after a rename or move.** The last-seen counter is kept per path and doesn't follow the note when it's renamed, because the server could lie about the rename. After `A` becomes `A2`, the other devices have nothing stored for `A2`. Rollback protection starts from zero there, and the server can serve them an old version at `A2` (encrypted for `A2`) without a warning. If the rename happens on a device that never saw the latest version of `A`, that device re-encrypts whatever version the server gives it for `A2`, and that becomes everyone's version. Fixing this needs an authenticated field holding the previous path and counter, in a new version of the format.
- **Version 1 files** (from before version 2). They don't say which note they belong to or which version they are. The server keeps them forever, in the history, the trash and the backups, for **every** note encrypted before version 2, even after it moves to version 2.

  On a device that has never seen a note in version 2 (a new browser, a private window), the server can serve, in its place, a version 1 file of any note with the same passphrase, or an old version of that note. It opens, with a strong warning that says exactly this ("it could be another encrypted note's file with the same passphrase, or an old version of this one"), but it opens. If you save, the swapped text is kept, now in version 2.

  **The strong protection is to change the passphrase after moving your notes to version 2.** With a new salt and passphrase, no old version 1 file opens. The app reminds you of this after it moves a note to version 2.
- **The code the browser runs comes from the server.** Markton is a web app: the JavaScript that asks for the passphrase, encrypts and decrypts is served by the server itself. **A malicious server can serve different code that keeps the passphrase or the text as you type it**, and nothing in the browser prevents that. Every web app that encrypts in the browser has this limit, and we can't solve it here.

  The encryption protects you from anyone who has the files, and from a server that only stores and serves data. It doesn't protect you from a server that changes the app. If that matters to you, run your own server (or one you trust to serve unmodified code), and only open encrypted notes there.
- **The device.** While a note is open, its text is in the browser's memory. Whoever controls the device, a browser extension with access to the page, a keyboard that learns what you type, or the clipboard can read it. The note locks itself after a few minutes of inactivity, but that doesn't protect a compromised device.
- **Weak passphrases.** Anyone with the file (from a backup, say) can try passphrases as often as they like, away from the server and its rate limits. The 600,000 iterations only slow each attempt down: a note is as strong as its passphrase. Use four or five random words.
- **Copies made before encryption.** Backups already taken, old commits in the git backup and copies on other devices may hold the text from before the note was encrypted. Markton doesn't delete them.
- **Tampering with the header.** If someone changes the path in the header to the path of the note where they put the file, that note fails with "Wrong passphrase (or the note's file was changed)" rather than the swap message. It still won't open, but the message is the generic one.

### Assumptions

- The browser has WebCrypto (only available over HTTPS) and a good source of randomness. The 96-bit IV is random and new on every save. The 16-byte salt is new when a note is encrypted, when its passphrase changes and when it's duplicated.
- The counter and the path are only as good as the device's `localStorage` and the passphrase: anyone who knows the passphrase can encrypt anything, with any path and counter. The counter runs from 1 to 9007199254740991 (2^53 − 1).
- The format and the checks live in `public/js/cifra.js`, the same file in the browser and on the server. They are tested in:
  - `test/unit/cifra.test.js`;
  - `test/unit/store.test.js`;
  - `test/integration/cifradas*.test.js`;
  - `test/e2e/notas-cifradas*.spec.js`.

  The behaviour against a malicious server (forged responses and files swapped on disk) is tested in `test/e2e/notas-cifradas-servidor.spec.js`.
