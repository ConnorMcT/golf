#!/bin/sh
# Assembles the click-through preview: the same app with simulated GPS and sample rounds.
set -e
cd "$(dirname "$0")"
rm -rf dist-preview && mkdir dist-preview
cp -r index.html style.css app.js logic.js course.js store.js device.js manifest.webmanifest icon-*.png fonts preview/*.js dist-preview/
