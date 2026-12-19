# GenQuery

Ask questions about your data files in plain language. GenQuery writes the SQL, runs it on your own machine, and shows the answer, a chart, the full table and the query behind it.

## Install

You need **Python 3.11 or newer** ([python.org/downloads](https://www.python.org/downloads/); on Windows, tick "Add python.exe to PATH" during setup). Nothing else: the interface is already built, and the start file installs the Python packages for you.

### 1. Get the code

With [Git](https://git-scm.com/downloads):

```
git clone https://github.com/almkrishna/GenQuery.git
cd GenQuery
```

Without Git: on the GitHub page press **Code**, then **Download ZIP**, and unzip it anywhere.

### 2. Start it

| System | What to do |
|---|---|
| Windows | Double-click `start.bat` |
| macOS / Linux | Run `bash start.sh` in a terminal |

The first start takes a few minutes. It creates a private `.venv` folder, installs the packages into it, and creates a file named `.env` for your AI key. Then it opens `http://localhost:8000` in your browser.

Keep the terminal window open while you use the app. Close it, or press Ctrl+C, to stop.

### 3. Add your AI key

Answers need a Gemini API key. Files can be added and explored without one.

1. Create a free key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Open the `.env` file in the GenQuery folder with a text editor.
3. Paste the key after `GEMINI_API_KEY=` and save.
4. Start GenQuery again.

Keep `.env` private. It is never uploaded to GitHub or packed into a zip. Use your own key: free quotas are per Google project, so a shared key shares its daily limit.

### 4. Check that it works

In the app, press **Use the sample data**, then ask "Which product categories earned the most revenue?" You should get a written answer, a chart and a table.

### Update to a newer version

```
git pull
```

Then start it again. If the list of packages changed, the start file installs the new ones. Your `.env`, your files and your chats are kept.

### Install by hand

The start file does these steps for you. Use them if you prefer to run each one yourself.

Windows:

```
python -m venv .venv
.venv\Scripts\python -m pip install -r backend/requirements.txt
copy .env.example .env
.venv\Scripts\python run.py
```

macOS / Linux:

```
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
cp .env.example .env
.venv/bin/python run.py
```

## Use it

1. **Add files.** Drop CSV, TSV, Excel (`.xlsx`) or Parquet files into the Files panel, or press **Use the sample data** to load three small retail tables. Each file becomes a table; each sheet of a workbook becomes its own table.
2. **Ask.** Type a question such as "Which product categories earned the most revenue?" Follow-up questions keep the context of the chat.
3. **Read the answer.** Each answer has a written summary and three tabs:
   - **Chart**: switch between the chart types that fit the result.
   - **Table**: sortable, with every row the query returned (up to the limit in the settings).
   - **SQL**: the query that ran. Edit it and press **Run** (or Ctrl+Enter) to run your version without another AI call.
4. **Export.** **Export CSV** downloads the full result of a query.

Other things in the Files panel:

- **Details** shows a table's columns with types, empty cells, distinct counts and example values, plus its first rows.
- **Delete** (the bin icon) removes a file and its tables.
- **Sync** re-reads every file in `data/uploads`, picks up files you added to or removed from that folder by hand, and rewrites all metadata, including the AI-written descriptions and starter questions.

## Check the answers

`test_data/employees.csv` is a made-up staff list of 500 people, and `test_data/questions.md` lists ten questions about it with the correct answers. Add the CSV in the Files panel, ask the questions, and compare. The numbers should match; the wording will differ.

`.venv\Scripts\python scripts/generate_test_data.py` writes both files again.

## What goes to the AI model

Queries run locally with DuckDB; your files are not uploaded. The AI model receives:

- table and column names, types, value ranges and a few example values per column;
- your question and the earlier questions in the same chat;
- the first rows of each result (30 by default), so it can write the answer.

On Gemini's free tier, Google may use this content to improve its products, so use non-sensitive data with a free key.

## Settings

Everything is in plain text files. Edit, save, and restart the app.

| File | What it controls |
|---|---|
| `config/settings.yaml` | App name and tagline, port, AI model, limits (rows, upload size, timeouts), where data is stored |
| `config/prompts.yaml` | The instructions sent to the AI model for writing SQL, writing answers and describing files |
| `.env` | The API key |

Useful settings:

- `llm.model`: the Gemini model. Your quotas per model are listed at [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit).
- `llm.summarize_results: false`: skip the written answer and use one AI call per question instead of two.
- `metadata.ai_descriptions: false`: profile files without any AI call.
- `query.max_result_rows`: rows shown per answer.

AI calls per action: one per question to write the SQL, one to write the answer, one more only if the first query fails; one per upload or Sync to describe the tables (several small files share a call).

## Safety of queries

Every query, whether written by the AI or edited by you, is parsed and checked before it runs. Only a single `SELECT` over the tables you added is allowed; statements that change data, read other files or change settings are refused. Queries are cancelled after 30 seconds.

## Project layout

```
backend/app/        the server (FastAPI)
  main.py             API routes and serving of the interface
  assistant.py        question -> SQL -> result -> answer
  catalog.py          uploads, deletes, sync and metadata
  engine.py           DuckDB: loading files, profiling, running queries
  sqlguard.py         the read-only check for every query
  storage.py          file list and chat history (SQLAlchemy, SQLite by default)
  llm/                the AI provider (Gemini); add others here
backend/tests/      automated tests
config/             settings.yaml and prompts.yaml
frontend/           the interface (React); frontend/dist is the built version
sample_data/        the sample retail tables
test_data/          a test file and its answer key
scripts/            make_zip.py, generate_sample_data.py, generate_test_data.py
data/               created on first start: your uploads and local databases
```

## Changing the interface

The built interface in `frontend/dist` is what the app serves, so nothing here is needed just to run it. To change the interface you need [Node.js](https://nodejs.org/) 20 or newer:

```
cd frontend
npm install
npm run dev        # live preview at http://localhost:5173 (start the backend too: python run.py --dev)
npm run build      # writes the new frontend/dist
```

`frontend/dist` is kept in the repository, so commit the rebuilt folder together with your change.

## Tests

```
.venv\Scripts\python -m pip install -r backend/requirements-dev.txt
.venv\Scripts\python -m pytest backend/tests
```

The tests use a scripted stand-in for the AI model, so they need no key and make no AI calls.

## Share it as a zip

For someone who does not use GitHub:

```
.venv\Scripts\python scripts/make_zip.py
```

This writes `release/GenQuery.zip` (under 1 MB) with the code, config, sample and test data and built interface. It leaves out your `.env`, your uploaded files and chats, and installed packages. Run it again after any change, so the zip is current.

Send the zip any way you send files: email attachment, Google Drive, OneDrive, a USB stick. The person who receives it:

1. Installs Python 3.11 or newer, if they do not have it.
2. Unzips the file anywhere and opens the `GenQuery` folder.
3. Runs `start.bat` (Windows) or `bash start.sh` (macOS / Linux). The first start installs the packages and creates `.env`.
4. Pastes their own key into `.env` after `GEMINI_API_KEY=`, saves, and starts it again.

The same steps move GenQuery to another folder or another computer of your own. Copy your `.env` across by hand if you want to keep using the same key there.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Python 3.11 or newer was not found" | Install Python and tick "Add python.exe to PATH", then start again |
| "No AI key is set" in the app | Add the key to `.env` and restart |
| "The Gemini API key was rejected" | Check the key in `.env` for missing characters or spaces |
| "The AI model's free quota is used up" | Wait a minute (per-minute limit) or until the next day (daily limit), or set another `llm.model` |
| "The model ... was not found" | Set `llm.model` in `config/settings.yaml` to a model your key can use |
| The browser shows nothing at `localhost:8000` | Check the terminal window is still open; if port 8000 is taken, change `app.port` in the settings |
| A file will not load | The message names the problem. Files must be CSV, TSV, `.xlsx` or Parquet and under the size limit |
