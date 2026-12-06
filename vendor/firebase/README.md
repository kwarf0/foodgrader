Firebase JS SDK 13.4.0 browser modules (app, auth, firestore), copied from the `firebase`
npm package so the site does not depend on a CDN and tests can run offline. The only change:
`firebase-auth.js` and `firebase-firestore.js` import `./firebase-app.js` instead of the
gstatic.com URL. Licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0), Copyright Google LLC.
