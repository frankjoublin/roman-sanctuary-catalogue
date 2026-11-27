# Roman Sanctuary Catalogue

A local, single-user tool for collecting archaeological excerpts and preparing source-linked catalogue entries.

## Start the app

On Windows, double-click `start-server.cmd`, then open <http://127.0.0.1:4317>. Use `stop-server.cmd` to stop it.

The OpenAI key belongs in a local `.env` file. Research material is stored locally in `prototype-data/`. Neither is included in GitHub releases or in the automatic updater package.

## Software updates

The app checks the configured public GitHub repository for a newer release. When one is ready, a blue **Update verfügbar** button appears in the app. Marion presses it once; the app installs the update and restarts while leaving `.env` and `prototype-data/` in place. The installed GitHub version appears in the header. Pushing a version tag such as `v0.2.8` automatically builds and publishes its update package.

The first installation of this update-aware version must be copied onto Marion's computer once. After that, updates use the button. See [GITHUB_SETUP.md](GITHUB_SETUP.md) for the setup and release steps.
