# GitHub setup and releases

Repository for account `frankjoublin`: `roman-sanctuary-catalogue`.

## Why public is the easy option

The updater reads the latest GitHub release without asking Marion to sign in. That requires a public repository. Public means that anyone can view the app's source code. The Git ignore rules and release packaging exclude `.env`, the OpenAI key, `prototype-data/`, `data/`, and `doc/`, so Marion's references, excerpts, catalogues, and source files stay on her computer.

A private repository would hide the source, but the updater would also need a secure GitHub sign-in/token for Marion. The current one-click updater is designed for public releases.

## Initial GitHub setup

1. On GitHub, create an **empty** repository named `roman-sanctuary-catalogue` under `frankjoublin`. Choose **Public** if you want Marion's updater to work without a sign-in. Do not add a README, `.gitignore`, or license on GitHub; those files are already in this project.
2. In a terminal opened in this project folder, run:

   ```powershell
   git init -b main
   git add .
   git status --short
   git commit -m "Initial app and one-click updater"
   git remote add origin https://github.com/frankjoublin/roman-sanctuary-catalogue.git
   git push -u origin main
   ```

3. Release `v0.2.0` contains the initial update-aware app. Release `v0.2.1` was a version-only test. Release `v0.2.2` includes a faster installer and a more patient restart screen. Release `v0.2.3` fixes the server handoff during installation. Release `v0.2.4` is a version-only test of the repaired updater. Release `v0.2.5` displays the installed version in the app header. Release `v0.2.6` keeps the app shell, header and footer within the viewport on desktop. Release `v0.2.7` adds the in-app German tutorial. Release `v0.2.8` shows the toolbar icons and colors in that tutorial. Version `v0.2.9` adds local research measurement, provenance tracking and human review markers; it is ready to publish as the next tagged update.
4. Install version 0.2.5 on Marion's computer once: stop her app, copy the contents of the release ZIP into the app folder, then start the app again. This one-time manual install is needed because earlier updater versions can close the app before the installer restarts it. The release ZIP has no `.env` or research data files, so her existing local data remains in place.

## Publishing later updates

1. Make and save the software changes in this project.
2. Increase the version in both `package.json` and `package-lock.json` (for example, from `0.2.8` to `0.2.9`).
3. Commit and push the changes to `main`.
4. Create and push a matching version tag, such as `v0.2.9`:

   ```powershell
   git tag v0.2.9
   git push origin v0.2.9
   ```

5. GitHub Actions automatically creates the release and attaches `sanctuary-catalogue-update.zip`. Wait for the **Package Marion's one-click update** workflow to finish. Marion's app will then show **Update verfügbar**; she presses it once to install and restart.

The automatic package contains only the app, its runtime dependency, and its startup scripts. The installer deliberately preserves the local `.env` and all of `prototype-data/`.
