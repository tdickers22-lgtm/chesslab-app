# ChessLab

Chess training built from your own chess.com games. It finds the mistakes that cost you points and turns them into training.

## Use it in your browser

**[Open ChessLab](https://tdickers22-lgtm.github.io)**. Nothing to install and no account. It works on Linux, Mac, Windows, Chromebooks and phones, in Chrome, Edge, Firefox and Safari.

The website is the whole of ChessLab: it runs in your browser, with Stockfish, and your games stay there. After the first visit it opens without internet too. Settings, Your data, Export makes one file of everything. Open that file in another browser or in the app and you go on where you were.

## Or get the app

The app has more puzzles (500,000, the website has 80,000), a faster engine, and your files on your own disk. It can also use Claude Code, Codex and Ollama on your computer for the Coach.

| Your computer | File |
|---|---|
| Mac with an M1 chip or newer | [ChessLab for Mac](https://github.com/tdickers22-lgtm/chesslab-app/releases/latest/download/ChessLab-mac-arm64.dmg) |
| Older Mac with an Intel chip | [ChessLab for Intel Macs](https://github.com/tdickers22-lgtm/chesslab-app/releases/latest/download/ChessLab-mac-x64.dmg) |
| Windows 10 or 11 | [ChessLab for Windows](https://github.com/tdickers22-lgtm/chesslab-app/releases/latest/download/ChessLab-win-x64.exe) |

**Linux:** use the website.

**Mac:** open the file and drag ChessLab to Applications. Not sure which Mac you have? Apple menu, About This Mac. If it says Chip, take the first one.

**Windows:** open the file. If a blue window says "Windows protected your PC", click More info, then Run anyway. The app is new and not signed, so Windows does not know it yet.

Then type your chess.com name. There is no password and no account.

## What is in it

- Every rated game you played, analysed on your own computer with Stockfish 18
- Your own mistakes as puzzles that come back until they stick
- More than 500,000 Lichess puzzles by theme, Rush, calculation, blindfold and board vision
- A rating for every kind of training
- Openings: your own lines, built from the games you play, with a drill, the lines you do badly in and the games where you left them
- Endgames: 44 kinds with more than 9,000 positions, played out to the end
- Seven courses with 78 lessons: openings for White from 1.e4, the Accelerated Dragon for Black, pawn structures, making a plan, converting won positions, pawn and rook endings
- 13 free classic books with a board beside the page
- Updates itself: a new version comes down while you play and installs when you close the app (switch it off in the menu, Update Automatically)
- Play against the engine, and an analysis board one click away

Everything stays on your computer, with the website in your browser. ChessLab asks chess.com for your public games and Lichess for some endgame answers. If you connect an AI account, your questions go there.

ChessLab counts how many people use it: when you start, and once a day, week and month, it opens a tiny file on GitHub, and GitHub counts how often that file was opened. No name, no games and no id go along. You can switch it off in Settings, Your data, Count me as a user.

**Coach (optional):** connect an AI account in Settings, Coach, and ChessLab explains your moves in words. It takes a key from OpenAI, Google Gemini (free keys), Anthropic, OpenRouter, xAI, DeepSeek, Mistral, Groq or any service with the OpenAI chat format, and models on your own computer through Ollama. Claude Code and Codex work too if you are signed in there. Without any of them you get Stockfish cards.

## Build it yourself

The app, with Node 24: `npm ci`, `npm run web`, `npm run stage`, `npm start`.

The website: `npm ci`, `npm ci --prefix site`, `node site/get.mjs site/stage`, then `node site/build.mjs site/dist --seed site/stage/content --pack site/stage/puzzles`. The folder `site/dist` goes on any static web host.
