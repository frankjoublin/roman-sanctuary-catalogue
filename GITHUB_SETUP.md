# GitHub setup and releases

Repository planned for account `frankjoublin`: `roman-sanctuary-catalogue`.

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

3. In GitHub, open **Releases** → **Draft a new release**. Create tag `v0.2.0`, use `main` as the target, give it a title such as `Version 0.2.0`, then publish it.
4. GitHub Actions builds `sanctuary-catalogue-update.zip` and attaches it to that release. Wait for the **Package Marion's one-click update** workflow to finish before using the update.
5. Install version 0.2.0 on Marion's computer once: stop her app, copy the contents of the release ZIP into the app folder, then start the app again. The release ZIP has no `.env` or research data files, so her existing local data remains in place.

## Publishing later updates

1. Make and save the software changes in this project.
2. Increase the version in both `package.json` and `package-lock.json` (for example, from `0.2.0` to `0.2.1`).
3. Commit and push the changes to `main`.
4. Draft and publish a GitHub release with the matching tag, such as `v0.2.1`, targeting `main`.
5. Wait for the packaging workflow to finish. Marion's app will show **Update verfügbar** the next time it checks GitHub. She presses it once; the app updates and restarts.

The automatic package contains only the app, its runtime dependency, and its startup scripts. The installer deliberately preserves the local `.env` and all of `prototype-data/`.
