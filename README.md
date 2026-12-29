# Larry's Garage 🏈

Live leaderboard and against-the-spread scoreboard for the Larry's Garage NFL pool.

**Live site:** https://larrysgarage.crme.workers.dev/

**Get the app on Android:** open the site in Chrome and tap **📲 Install** at the top (or Chrome's ⋮ menu →
**Install app** / **Add to Home screen**). It gets its own icon and opens full screen, and it always shows the
latest picks and scores.

**Weekly files — do it yourself:** go to https://larrysgarage.crme.workers.dev/#upload (or tap
**Commissioner upload** at the bottom of any page), sign in with the upload password, drop the .docx and/or
.xlsx, fix anything it flags, and press **Publish**. Use **Manual override** to change games, picks, scores,
totals or the winner note by hand, and **History & undo** to put back an earlier version.

**You don't need to run anything yourself.** Open Claude Code on this repository and ask in plain words, e.g.:

- *"Here are this week's files, publish the Week 13 update."* (attach the .xlsx and/or .docx)
- *"Change the picks deadline text to 7 p.m. Thursday."*
- *"Make the leaderboard show each player's best week."*
- *"Something looks wrong on the Scores tab — can you check it?"*

Every change Claude pushes to `main` goes live automatically on Cloudflare in about 2 minutes.

Technical notes for Claude live in [CLAUDE.md](CLAUDE.md).
