# UniDesk

UniDesk is a Windows desktop app that helps university students organise their studies in one place: modules, assignments, a calendar and timetable, exams and results (with GPA), notes, study planning, reminders and alarms, a media player, and a built-in PDF viewer ("PDF Studio") with study tools.

It is **local-first**: your data stays on your own computer. There is no UniDesk account and no UniDesk server.

**Website and download:** https://nisalya44.github.io/UniDesk_App/  
**User guide (PDF):** https://nisalya44.github.io/UniDesk_App/UniDesk-User-Guide.pdf

## Getting started

1. Install and open UniDesk (Windows).
2. On the first run, a welcome window asks for your name, degree and university. You can skip it and change these later in Settings.
3. Add your own modules (the module list starts empty), then assignments, exams and timetable items.

## Highlights

- **Dashboard, modules, assignments, notes, calendar and timetable**
- **Exams, results, GPA and ranking tools**, including a data check for wrong student IDs
- **Reminders, alarms and desktop notifications**, with your own sounds
- **Background mode**: optionally keep UniDesk in the system tray, and launch at Windows startup
- **Backups**: save everything to a file, or to your own Google Drive
- **PDF Studio**: tabs, search (case / whole word / history), highlight, underline, pen, shapes and notes, export a PDF with your marks, page manager (reorder, rotate, delete, extract, merge), study notes, flashcards, quizzes, read-aloud, offline OCR for scanned pages, presentation mode, print, rebindable shortcuts
- **AI assistant** (optional, in the PDF viewer)

## Optional features and what they need

| Feature | What you need |
| --- | --- |
| AI assistant | Your own free Google Gemini API key. Turn it on in Settings, Preferences, AI assistant. The key is encrypted with Windows and never reaches the web page. |
| Google Drive backup | A Google "Desktop app" OAuth sign-in file (JSON). In Google Cloud Console go to APIs & Services, Credentials, Create OAuth client ID, type Desktop app, then download the JSON and add it in Settings. Only the `drive.file` permission is requested. |

Everything else works offline without either of these.

## Privacy

UniDesk makes no network calls on its own. Data leaves your computer only if you turn on the AI assistant (page text you ask about is sent to Gemini) or Google Drive backup (backups go to your Drive). See `docs/privacy.html`.

## Development

The app is plain JavaScript with no bundler and no runtime dependencies in the web part (PDF.js, pdf-lib, fflate and tesseract.js are vendored in `public/unidesk/vendor`). The desktop shell is Electron (`main.cjs`, `preload.cjs`).

```bat
npm install
npm test
npm start
```

`npm test` runs the test suite, and `npm start` opens the app. New features are added as separate modules rather than growing `app.js`.

## Building the installer (Windows)

```bat
npm run dist
```

This creates a small web installer in `dist\nsis-web`: `UniDesk-Setup-<version>.exe` (under 1 MB) plus `unidesk-desktop-<version>-x64.nsis.7z`, which the installer downloads from the matching GitHub Release (tag `v<version>`) during setup. Upload **both** files to the release. The installer is per-user, so it needs no admin rights.

## License

MIT, see [LICENSE](LICENSE).
