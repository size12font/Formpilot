# FormPilot landing page

A standalone static page with a local, fictional-data form demo.
It does not read extension storage or send visitor input anywhere.

Run the development server from the repository root.

```sh
pnpm site:dev
```

Open `http://127.0.0.1:4173`.

```sh
pnpm site:build
pnpm site:preview
```

The build output is `website/dist`.
The extension's source and build configuration are separate.
The primary calls to action lead to the demo because a public extension listing has not been configured.
After a successful fill, **Try the Chrome preview** opens the installation guide at `#install`.
The guide is also available in the FAQ.
Run `pnpm test:browser:site` to build the site and check the demo and guide in muted Chromium.

The demo supports three sample forms, field selection, preview, sequential filling, manual edits, and undo.
Switching forms or resetting cancels an active fill.
Existing field values and edits made during filling are preserved.
The page includes keyboard tab controls, status announcements, mobile navigation, native FAQ disclosures, and reduced motion support.

Fonts are served locally under the SIL Open Font License.
See `public/DM-Sans-OFL.txt` and `public/Manrope-OFL.txt`.
Both licenses are copied into the production build.
