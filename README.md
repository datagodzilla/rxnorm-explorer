# RxNorm Explorer

A small web app that runs on your own computer and shows how RxNorm, the US drug vocabulary, connects any drug to its active ingredient.

| Tab | What it does |
| -- | -- |
| **Term types** | Pick a term type, such as SCD or GPCK, and see how it leads to the ingredient (IN): the term types along the way are boxes, the relationships are labelled arrows |
| **Drug types** | Type a drug's name or RXCUI. The app works out its term type, draws every concept between it and its ingredient, and gives you the SQL behind the drawing |
| **RxNav search** | Search by name or RXCUI and browse everything RxNorm relates the concept to, grouped by term type, as NLM's RxNav does |

Everything runs in Docker: the app, a Postgres database and a loader that fills it. No NLM download or account is needed. The image carries NLM's [RxNorm Current Prescribable Content](https://www.nlm.nih.gov/research/umls/rxnorm/docs/prescribe.html), which NLM provides in the public domain, and a new image is published every month.

## Contents

- [1. Install and launch](#1-install-and-launch)
- [2. A five-minute tour](#2-a-five-minute-tour)
- [3. Using each tab](#3-using-each-tab)
- [4. Monthly RxNorm updates](#4-monthly-rxnorm-updates)
- [5. Everyday commands](#5-everyday-commands)
- [6. Troubleshooting](#6-troubleshooting)
- [7. Bundled subset or full release](#7-bundled-subset-or-full-release)
- [8. Running without Docker](#8-running-without-docker)
- [9. For maintainers](#9-for-maintainers)

## 1. Install and launch

### What you need

- **Docker Desktop**, for Mac (Intel or Apple Silicon), Windows or Linux: <https://www.docker.com/products/docker-desktop/>. Start it and wait until it says it is running.
- About 1 GB of free disk space.
- An internet connection for the first download only.

### Download and start

Open a terminal (on Windows, PowerShell) and run:

```bash
mkdir rxnorm-explorer
cd rxnorm-explorer
curl -LO https://github.com/datagodzilla/rxnorm-explorer/releases/latest/download/docker-compose.yml
docker compose up -d
```

What happens:

1. `curl` downloads `docker-compose.yml`, the one file you need. It describes the three containers.
2. `docker compose up -d` downloads the images (about 300 MB, first time only) and starts them in the background.
3. The loader fills the database from the bundled RxNorm release. This takes about a minute.

To watch the loader, run:

```bash
docker compose logs -f loader
```

Wait for `loader: done`, then press `Ctrl+C`. That stops the log display, not the loader.

### Open the app

Open <http://127.0.0.1:4173> in your browser.

The **Term types** tab works at once. **Drug types** and **RxNav search** show "The rxnorm schema is not loaded" until the loader has finished; reload the page after `loader: done`.

The app is reachable from your own computer only. Nothing is exposed to your network.

### Stop and start again

```bash
docker compose down     # stop; the loaded data is kept
docker compose up -d    # start again; nothing is reloaded
```

Always run these from the `rxnorm-explorer` folder, where `docker-compose.yml` is.

## 2. A five-minute tour

This tour answers one question: **what is the ingredient of RXCUI 861025?**

1. **Term types tab.** Pick `SCD` in the **Term type** list. The graph shows the path RxNav uses: `SCD --consists_of--> SCDC --has_ingredient--> IN`. A clinical drug consists of components (ingredient plus strength), and each component has an ingredient.
2. **Drug types tab.** Type `861025` and press **Find**. The card under the search box shows term type **SCD**, *metformin hydrochloride 100 MG/ML Oral Solution*. The graph walks it to the component *metformin hydrochloride 100 MG/ML* and then to the ingredient **metformin, RXCUI 6809**.
3. **Generate SQL query.** Click it to see the query that produced the graph, with a comment on each hop. Click **Copy** to put it on your clipboard. It runs unchanged in `psql` against any database with the `rxnorm` tables.
4. **RxNav search tab.** Type `6809` and press **Search**. You see everything RxNorm links to metformin: the precise ingredient *metformin hydrochloride*, dose forms, clinical drugs such as 861025, and brands such as Glucophage. Click any box to re-centre on it.
5. **Back to Drug types.** Type `Synjardy`, a combination drug, and tick one of its rows. The graph fans out into two components and two ingredients, empagliflozin and metformin.

## 3. Using each tab

### Term types

- **Term type:** all 19 RxNorm term types are in the list on the left.
- **Routes shown:**
  - *RxNav default path* draws the one path NLM's RxNav uses.
  - *All routes toward the ingredient* adds every other route along the six ingredient-ward relationships: `consists_of`, `has_ingredient`, `contains`, `tradename_of`, `has_part` and `form_of`. The default path stays on the middle row, with heavy arrows.
- The sidebar lists each step with its meaning and row count, and walks through one real example.
- **Download graph as SVG** saves the graph as drawn.

Good term types to compare: `SCD` (two hops), `SBD` (a branded drug, two hops), `GPCK` (a pack, three hops: `GPCK --contains--> SCD`, then as SCD) and `BPCK` (four hops).

### Drug types

Type a drug's name, part of it, or an RXCUI, and press **Find**. You don't choose a term type; the app works it out.

| What you type | What happens |
| -- | -- |
| A whole name, such as `metFORMIN hydrochloride 100 MG/ML Oral Solution` or `Jardiance` | The name, or any of its RxNorm synonyms, is matched exactly. If one concept has it, its term type and RXCUI are shown under the search box and the graph is drawn at once |
| Part of a name, such as `metformin 500` | Every concept whose name contains all the words is listed in a table: term type, name, RXCUI and status, grouped by term type, up to 100 rows |
| An RXCUI, such as `861025` | That concept is shown and drawn |

In the table:

- Each row has a checkbox, and only one can be ticked at a time.
- Ticking a row draws that concept's graph. Ticking another row replaces the drawing, and unticking clears it.

After an exact match, the link **Show every name containing these words instead** switches to the table. For example, typing `metformin` finds the ingredient; the link then lists every concept with metformin in its name.

Reading the result:

- The card under the search box shows the term type, RXCUI, status and name of the concept drawn.
- The graph has one column per term type on the default path, and each box is one concept.
- A combination drug fans out into one component and one ingredient per active substance.
- A column with more than eight concepts shows the first eight and says how many it left out.

**Generate SQL query** shows the query that finds the ingredient, with a comment on each hop, followed by the search query that found the concept. **Copy** puts both on the clipboard.

### RxNav search

1. Type a name (`metformin`, `Jardiance`) or an RXCUI (`860975`) and press **Search**. An exact name is tried first, then names containing the words.
2. Pick a match. The result has three columns of boxes, one box per term type: clinical concepts on the left, ingredients and forms in the middle, branded concepts on the right.
3. Click any concept to re-centre on it.
4. **Open in NLM RxNav** opens the same concept on NLM's site, for comparison.
5. **Draw its path to the ingredient** opens the concept in the Drug types tab.

**Include obsolete concepts** walks through retired and suppressed concepts as well, and shows them struck through. With the bundled data it finds nothing extra, because the prescribable subset holds current concepts only. Load the full release to use it; see [section 7](#7-bundled-subset-or-full-release).

## 4. Monthly RxNorm updates

NLM publishes a new RxNorm release on the first Monday of each month. On the 8th, GitHub Actions builds a new image of this app with that release inside, tagged `:latest` and `:rxnorm-YYYY-MM-DD`.

### Update by hand (once a month, any day after the 8th)

From the `rxnorm-explorer` folder:

```bash
docker compose pull          # download the new image (and any Postgres update)
docker compose up -d         # restart the app on the new image
docker compose up loader     # load the new release; ends with "loader: done"
```

If there is no new release yet, the loader says `nothing to do` and changes nothing. While a load runs (about a minute), the Drug types and RxNav search tabs may pause or show an error; reload the page when it has finished.

### Check which release you have

The release loaded in the database:

```bash
docker compose exec db psql -U postgres -d rxnorm \
  -c "SELECT release_file, loaded_at, rxnconso_rows, rxnrel_rows FROM rxnorm.load_info"
```

The release inside the image you have downloaded:

```bash
docker image inspect ghcr.io/datagodzilla/rxnorm-explorer:latest \
  --format '{{ index .Config.Labels "gov.nlm.rxnorm.bundled-release" }}'
```

A file named `RxNorm_full_prescribe_10052026.zip` is the release of 5 October 2026: NLM writes the date as month, day, year.

### Update automatically (Mac or Linux)

Let `cron` run the update on the 10th of each month at 09:00. Find where `docker` is installed with `command -v docker`, for example `/usr/local/bin/docker`. Then run `crontab -e` and add this line, with your own path to `docker`:

```bash
0 9 10 * * cd "$HOME/rxnorm-explorer" && /usr/local/bin/docker compose pull -q && /usr/local/bin/docker compose up -d && /usr/local/bin/docker compose up loader >> "$HOME/rxnorm-explorer/update.log" 2>&1
```

Docker Desktop must be running at that time. The result of each run goes to `update.log` in the same folder.

### Stay on one release

To keep a release, for example while you finish a piece of work, create a file named `.env` next to `docker-compose.yml` containing:

```bash
RXNORM_EXPLORER_TAG=rxnorm-2026-10-05
```

Then `docker compose pull` fetches that release and no other. Delete the line to follow `:latest` again.

### If you use the full release

The full release is not bundled; see [section 7](#7-bundled-subset-or-full-release). Each month:

1. Download the new `RxNorm_full_MMDDYYYY.zip` from [NLM's RxNorm files page](https://www.nlm.nih.gov/research/umls/rxnorm/docs/rxnormfiles.html), signed in with your UMLS account.
2. Move it into the `rxnorm` folder next to `docker-compose.yml`. You can delete last month's zip; the loader always takes the newest file.
3. Load it:

```bash
docker compose up loader
```

## 5. Everyday commands

Run these from the `rxnorm-explorer` folder.

| Task | Command |
| -- | -- |
| Start | `docker compose up -d` |
| Stop (data is kept) | `docker compose down` |
| Is it running? | `docker compose ps` |
| See the app's log | `docker compose logs app` |
| See the loader's log | `docker compose logs loader` |
| Monthly update | `docker compose pull && docker compose up -d && docker compose up loader` |
| Reload the current release | `RXNORM_RELOAD=1 docker compose up loader` |
| Use another port | `PORT=5000 docker compose up -d`, then open <http://127.0.0.1:5000> |
| Remove everything, data included | `docker compose down -v` |

## 6. Troubleshooting

| What you see | Cause | What to do |
| -- | -- | -- |
| `Cannot connect to the Docker daemon` | Docker Desktop is not running | Start Docker Desktop, wait until it says it is running, and try again |
| `curl: (22) ... 404` when downloading `docker-compose.yml` | No release has been published yet | Download `docker-compose.yml` from the repository's main page instead |
| `port is already allocated` | Another program uses port 4173 | `PORT=5000 docker compose up -d`, then open <http://127.0.0.1:5000> |
| "The rxnorm schema is not loaded" in Drug types or RxNav search | The loader has not finished, or it failed | `docker compose logs loader`. If it stopped with an error, run `docker compose up loader` again |
| `docker pull` asks you to log in | The image is not public yet | Tell the maintainer, or [build the image yourself](#9-for-maintainers) with `docker compose build` |
| "No RxNorm concept has that RXCUI" | The RXCUI is not in the loaded release, which is the prescribable subset unless you loaded the full one | Look it up on [NLM RxNav](https://mor.nlm.nih.gov/RxNav/). Retired drugs need the full release |
| The page does not open | The app container is not running | `docker compose ps`, then `docker compose logs app` |

To start completely afresh, run `docker compose down -v`, then `docker compose up -d`.

## 7. Bundled subset or full release

| | Bundled prescribable subset | Full release in `./rxnorm` |
| -- | -- | -- |
| Download | None | `RxNorm_full_MMDDYYYY.zip` from [NLM](https://www.nlm.nih.gov/research/umls/rxnorm/docs/rxnormfiles.html), with a free UMLS account |
| Licence | Public domain | UMLS licence: for your own use, not for redistribution |
| Concepts | Current, prescribable ones only | Everything, including obsolete, suppressed and non-prescribable concepts |
| Include obsolete concepts | Finds nothing extra | Works |
| Good for | Learning, looking up current drugs, walking a drug to its ingredient | Mapping historical data, where old records point at retired concepts |

To use the full release, create a folder named `rxnorm` next to `docker-compose.yml`, put the zip in it and run `docker compose up loader`.

- A zip in `./rxnorm` always takes precedence over the bundled subset.
- The loader never replaces a full release with the bundled subset. To go back to the subset, delete the zip from `./rxnorm` and run `RXNORM_RELOAD=1 docker compose up loader`.

The Term types tab's counts come from `data/graph.json`, built from the full 2026-10-05 release, whichever data is loaded.

### How the three containers fit together

| Container | What it does |
| -- | -- |
| `db` | Postgres 17. The data lives in the `rxnorm-data` Docker volume, so it survives restarts. No port is published to your computer |
| `loader` | Runs once and exits. It loads `RXNCONSO` and `RXNREL`, RxNorm's own rows only (`sab = 'RXNORM'`), builds indexes and creates the read-only role `rxnorm_reader`. It does nothing unless there is a newer zip or a newer image |
| `app` | This app, connected as `rxnorm_reader`. Its port is published on `127.0.0.1` only |

The app runs only `SELECT` statements that it builds itself, in read-only sessions.

Postgres is reachable only from the other two containers, so the passwords in `docker-compose.yml` are defaults for that private network. To set your own, create a `.env` file with `POSTGRES_PASSWORD=...` and `RXNORM_READER_PASSWORD=...` before the first start.

## 8. Running without Docker

The app itself needs only Node 18 or newer; it has no npm dependencies.

```bash
git clone https://github.com/datagodzilla/rxnorm-explorer.git
cd rxnorm-explorer
npm start                      # then open http://127.0.0.1:4173
```

The Term types tab works straight away. The other two tabs read a Postgres schema named `rxnorm` that holds NLM's RRF tables `rxnconso` and `rxnrel`, through the `psql` program:

| Setting | Default | Purpose |
| -- | -- | -- |
| `RXNORM_APP_DB_URL` | `postgresql://omop_agent_ro@localhost:5432/ohdsi_learning` | The role and database to read. No password in the URL: use trust authentication, `~/.pgpass` or `PGPASSWORD` |
| `PSQL_BIN` | `psql` on your PATH | Full path to `psql`, for example `/opt/homebrew/opt/postgresql@17/bin/psql` |
| `PORT` | `4173` | The port to listen on |

For example:

```bash
RXNORM_APP_DB_URL=postgresql://ohdsi_user@localhost:5432/ohdsi_learning \
PSQL_BIN=/opt/homebrew/opt/postgresql@17/bin/psql \
npm start
```

`docker/load_rxnorm.sh` shows the tables and indexes the app expects.

## 9. For maintainers

### Publish to GitHub

One command builds the image, runs the whole bundle as a test, and pushes:

```bash
tools/publish.sh            # tags v1.0.0 the first time
tools/publish.sh v1.1.0     # later versions
```

It needs Docker Desktop running and `gh` logged in (`gh auth login -h github.com`). It does the following:

1. Runs the unit tests.
2. Builds the image with NLM's newest prescribable release.
3. Starts the bundle on port 4199 and checks that the app walks RXCUI 861025 to metformin (6809). It then removes the test containers and their data.
4. Commits, creates the public repository `datagodzilla/rxnorm-explorer` if it is missing, and pushes `main` and the tag.

GitHub Actions (`.github/workflows/docker-publish.yml`) then builds the image for Intel and Apple Silicon and publishes it as `ghcr.io/datagodzilla/rxnorm-explorer`. A `v*` tag also creates a release with `docker-compose.yml` attached, which is the file users download.

First time only: GitHub may create the image as private. Open the package settings at <https://github.com/users/datagodzilla/packages/container/rxnorm-explorer/settings> and set its visibility to **Public**.

### Monthly builds

Nothing needs to be done by hand. On the 8th of each month the workflow finds NLM's newest prescribable release, builds the image with it and tags it `:latest` and `:rxnorm-YYYY-MM-DD`. To run a build now:

```bash
gh workflow run docker-publish.yml -R datagodzilla/rxnorm-explorer
```

To build an image locally with a given release:

```bash
docker build --build-arg RXNORM_PRESCRIBE_FILE=RxNorm_full_prescribe_10052026.zip -t rxnorm-explorer .
```

### Layout

| Path | What it holds |
| -- | -- |
| `server.js` | The HTTP server: the JSON endpoints and the static files |
| `lib/graph.js` | Term-type logic: default path, alternative routes, columns for drawing |
| `lib/concepts.js` | Concept logic: search, the path of one concept, related concepts. All the SQL is built here |
| `lib/db.js` | Read-only access through `psql`, and the quoting of anything typed by the user |
| `public/` | The page: `index.html`, `styles.css`, `app.js` (first tab), `tabs.js` (tab strip and the other two tabs) |
| `data/graph.json` | Term types, relationships and default paths |
| `Dockerfile`, `.dockerignore` | The image: Node 22 on Alpine with the `psql` client, `unzip` and NLM's prescribable zip in `/opt/rxnorm`. It runs the app, or the loader |
| `docker-compose.yml` | The bundle: Postgres, loader and app |
| `docker/load_rxnorm.sh` | The loader |
| `.github/workflows/docker-publish.yml` | Tests, then builds and publishes the image, monthly and on every push |
| `tools/publish.sh` | Build, smoke-test and push, in one command |
| `tools/build_data.py`, `tools/pglite_backend.js` | Development tools from the original workspace. They expect its `.venv` and `tutorial/` folders; the app runs without them |
| `test/` | Automated tests: `npm test` |

### Endpoints

All `GET`:

| Endpoint | Returns |
| -- | -- |
| `/api/term-types` | The 19 term types |
| `/api/path?from=SBD&mode=default\|all` | The term-type graph for the first tab |
| `/api/concepts?q=jardiance&contains=1` | Concepts of any term type matching a name or an RXCUI. `contains=1` skips the whole-name match |
| `/api/concept-path?rxcui=1664321` | One concept's path to the ingredient, and its SQL |
| `/api/rxnav/search?q=metformin` | Concepts matching a name or an RXCUI |
| `/api/rxnav/related?rxcui=6809&obsolete=1` | Everything related to a concept, by term type |

### Where the data comes from

| Data | Source |
| -- | -- |
| Term types, relationships, row counts (first tab) | `data/graph.json`, built from the full 2026-10-05 release, RxNorm's own rows only |
| Default paths, all 306 | NLM's [RxNav Views](https://lhncbc.nlm.nih.gov/RxNav/applications/RxNavViews.html) path table, in `data/graph.json` |
| Concepts, names and links (second and third tabs) | The loaded `rxnorm.rxnconso` and `rxnorm.rxnrel` tables, `sab = 'RXNORM'` rows only |

### What has and has not been checked

| Item | Status |
| -- | -- |
| Logic, SQL building, input quoting, server | 25 automated tests pass, including hostile input and attempts to read files outside `public/` |
| The page, all three tabs | 49 checks pass in a simulated browser, with database calls answered by an in-process Postgres holding every `SAB = 'RXNORM'` row of the 2026-10-05 release |
| Related concepts against NLM | For metformin (6809), Jardiance 10 MG (1545664) and metformin 500 MG tablet (861007), all 19 term-type groups equal the result of NLM's `allrelated` API |
| The generated SQL | The query shown for Synjardy was run as displayed and returned the two ingredients drawn |
| The bundled data | The 2026-10-05 prescribable zip holds 141,074 RxNorm name rows and 612,972 RxNorm relationship rows; RXCUI 861025 (SCD) and 6809 (IN) are in it |
| The loader's choice of zip | Tested with stand-ins for `psql` and `unzip` across six cases: fresh start, already loaded, newer image, full release kept, own zip added, own zip already loaded |
| The Docker image and bundle, end to end | **Not yet run.** `tools/publish.sh` runs this test before every push |
| The page in a real browser | **Not yet opened.** The colours and layout, the clipboard copy and the SVG download are untested |

This product uses publicly available data from the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product.
