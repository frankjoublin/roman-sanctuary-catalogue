# Roman Sanctuary Catalogue

A local, single-user tool for collecting archaeological excerpts and preparing source-linked catalogue entries.

## Start the app

On Windows, double-click `start-server.cmd`, then open <http://127.0.0.1:4317>. Use `stop-server.cmd` to stop it.

The OpenAI key belongs in a local `.env` file. Research material is stored locally in `prototype-data/`. Neither is included in GitHub releases or in the automatic updater package.

## Software updates

The app checks the configured public GitHub repository for a newer release. When one is ready, a blue **Update verfügbar** button appears in the app. Marion presses it once; the app installs the update and restarts while leaving `.env` and `prototype-data/` in place. The installed GitHub version appears in the header. Pushing a version tag such as `v0.2.9` automatically builds and publishes its update package.

## Research usage measurement

The header's green **Arbeit erfassen** button starts a local measurement session. Choose the task and whether the session is AI-assisted or manual. Editing and AI tools are locked outside a session; AI features are also locked in manual baseline sessions. The session pauses after ten minutes without browser activity and is paused after a page reload. Stop a session with the red button. Sessions with at least one hour of active time offer a six-dimension NASA-TLX questionnaire.

Usage events are appended to `prototype-data/usage-events.jsonl`. The log uses a server-side field whitelist and contains event types, times, durations, coarse task/mode labels, and internal record IDs. It excludes excerpt and catalogue text, prompts, full citations, uploaded files, and API keys. Usage data is not sent to GitHub and is excluded from release packages. The **Protokoll** button downloads JSONL or CSV for the researcher's local analysis and can reset the log after confirmation when no work session is active.

Excerpts and catalogue sentence blocks store provenance in their respective local JSON records. Existing records without provenance remain marked as unknown. New AI and human text records store their origin, editor history and human validation status. For AI-origin text, the app records a token-level text-retention percentage after edits. This is a text similarity measure, not an assessment of factual quality.

The first installation of this update-aware version must be copied onto Marion's computer once. After that, updates use the button. See [GITHUB_SETUP.md](GITHUB_SETUP.md) for the setup and release steps.
