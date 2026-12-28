# Potion

Potion is a note, task, and database application. Pages are made of blocks, and databases are organized with table, board, calendar, timeline, and other views. The backend is written entirely in Python. The desktop application runs on Windows and macOS.

Potion is a project for the Python Programming course at Manisa Celal Bayar University.

Version: 1.1.0

## Features

- **Block editor:** text, headings, lists, to-dos, code, equations, quotes, callouts, images, videos, files, bookmarks, drawings, tabs, buttons, and synced blocks.
- **Database views:** table, board, list, gallery, calendar, timeline, feed, form, map, chart, and dashboard.
- **Filtering and grouping:** filters, sorting, grouping, sub-grouping, and relative date filters.
- **Properties:** formulas, relations, rollups, people, dates, verification, locations, and button properties.
- **Planning:** sub-items, timeline dependencies, row templates, and automations.
- **Study tools:** AI Study Assistant with chat, note and file summaries (PDF, TXT, DOCX), quizzes, and study plans. The AI features need your own API key.
- **Focus and habits:** Pomodoro timer, Habit Tracker, and a weekly planner.
- **Collaboration on the local network:** shared editing, comments, @mentions, reminders, and an inbox.
- **Search:** full-text search, search filters, and find and replace within a page.
- **History:** undo, redo, and restoring an earlier version from page history.
- **Import and export:** Markdown, CSV, and HTML import; Markdown, HTML, CSV, and PDF export.
- **Other:** tabs, chart view, focus mode, page analytics, audit log, and light and dark themes.

## Download

Ready-made builds are on the Releases page of the GitHub repository.

| System | File |
|---|---|
| Windows 10 and 11, 64-bit | `Potion-1.1.0-windows-x64.exe` |
| macOS 11 and later, Apple Silicon | `Potion-1.1.0-macos-arm64.zip` |

On Windows, run the exe file. Because the app is not signed, SmartScreen may show a warning. In that case, choose More info, then Run anyway. The window uses WebView2, which is included in Windows 11 and is installed on most Windows 10 computers.

On macOS, open the zip file and move Potion.app to the Applications folder. Because the app is not signed, macOS blocks the first launch. Open it with the Open Anyway button in System Settings under Privacy & Security. On Intel Macs, build the app from source.

## Development

Python 3.13 is required.

```
git clone <repository-url>
cd python_proje_potion
python -m pip install -r requirements.txt
```

| Command | Purpose |
|---|---|
| `run.bat` | Opens the desktop window on Windows |
| `bash run.sh` | Opens the desktop window on macOS and Linux |
| `run.bat --browser` | Runs only the server; the app is used from a browser |

While developing, set the `POTION_VERI` environment variable to use a separate data folder so that your real notes are not touched:

```
set POTION_VERI=%TEMP%\potion-test
export POTION_VERI=/tmp/potion-test
```

The first line is for Windows; the second is for macOS and Linux.

`python installer/smoke_test.py` (smoke test) starts the app with empty temporary data and checks that the main endpoints respond. To test a built file, pass its path as an argument: `python installer/smoke_test.py dist/Potion.exe`

## Building

```
python -m pip install -r requirements-build.txt
```

| System | Command | Output |
|---|---|---|
| Windows | `build.bat` | `dist\Potion.exe` |
| macOS | `bash build.sh` | `dist/Potion.app` |

PyInstaller builds only for the operating system it runs on. The Windows file is produced on Windows, and the macOS file on macOS.

### Releasing from GitHub

When a tag starting with `v` is pushed, the workflow in `.github/workflows/build.yml` builds for Windows and macOS, runs the smoke test on both, and uploads the files to the Releases page.

```
git tag v1.1.0
git push origin v1.1.0
```

The tag must match `__version__` in `app/__init__.py`. The workflow can also be started by hand from the Actions tab. In that case, the files are added to the workflow outputs instead of Releases.

## Project Structure

```
app/                  application
  main.py             desktop shell; starts the server and the window
  api.py              Flask REST endpoints
  db.py               SQLite schema, connections, and search index
  ops.py              operation and transaction engine, undo
  queries.py          filtering, sorting, and grouping
  formula.py          formula language
  realtime.py         real-time shared workspace
  notifications.py    notifications and reminders
  automation.py       database automations
  templates.py        row templates
  history.py          page history
  preview.py          bookmark previews
  desktop.py          operating system integration
  seed.py             example content on first launch
  web/                user interface: HTML, CSS, and JavaScript
installer/            PyInstaller spec, macOS icon, and smoke test
.github/workflows/    GitHub Actions build workflow
start.py              entry point for the built application
```

## Data

| System | Location |
|---|---|
| Windows | `%APPDATA%\Potion\potion.db` |
| macOS | `~/Library/Application Support/Potion/potion.db` |
| Linux | `~/.local/share/Potion/potion.db` |

The database is SQLite. It uses WAL mode and FTS5 for full-text search. Data stored under the app's previous name (`%APPDATA%\PythonNotion` on Windows) is copied to the new folder on first launch. The old folder is kept in place as a backup.

## Architecture

The interface runs in a pywebview window. The window uses WebView2 on Windows and WebKit on macOS, and talks to a local Flask server that listens only on 127.0.0.1. The server runs on waitress.

The client never updates rows directly. Every change is sent to the `POST /api/transaction` endpoint as a list of operations:

```json
{"operations": [
  {"pointer": {"table": "block", "id": "...", "spaceId": "..."},
   "command": "set", "path": ["properties", "title"], "args": [["hello"]]}
]}
```

The commands are `set`, `update`, `listAfter`, `listBefore`, and `listRemove`. The whole list is applied in a single SQLite transaction; if one operation fails, none of them are written. Each transaction is stored in the `transaction_log` table together with its inverse. Undo and page history are built from this log. The first element of `path` is checked against the `IZINLI_KOLONLAR` allow-list in `app/ops.py`, so the client cannot write to a column that is not allowed.
