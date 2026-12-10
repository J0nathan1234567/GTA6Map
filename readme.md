# Leonida Map — Field Guide

This is a first mobile-friendly version of an independent GTA VI companion map. It is designed to be added to the home screen from Safari on iPhone or Chrome on Android.

## What is here

- A zoomable, pannable map of Leonida.
- Search for mapped locations.
- Switch map categories on and off, including gang activity, banks, jewelry stores, and activities when those categories are present in the source data.
- Expand the gang layer to turn individual gangs on and off, and expand collectible cards to filter by series.
- Show the day-style map with a blue, softly rippled ocean backdrop around the island.
- Tap a marker to see its name, area, and community location notes when available. Cards without a specific note still explain that the pin marks their listed location.
- Remember the selected layers on the same device.

The **Jewelry stores** layer is derived from community location names that explicitly mention jewelry or jewellery; it currently finds 27 entries. The source also has a separate **Smash 'n' Grabs** layer. These community labels can change and may not cover every store in the game.

## Preview on a computer

The files need to be served from a local web server because browsers restrict maps and installable apps opened directly as files. From this folder, run:

```text
python -m http.server 4173
```

Then open `http://localhost:4173` in a browser. The map tiles and location data load from the community map project, so the computer needs an internet connection.

## Add it to a phone

The app needs to be hosted at an HTTPS address first. On iPhone, open that address in Safari, tap Share, then choose **Add to Home Screen**. On Android, open it in Chrome and choose **Install app** or **Add to Home screen**. Publishing in the Apple App Store or Google Play would be a later step and would require a native app build.

## Map data and credits

The base map tiles and community location data are provided by [Open GTA 6 Map](https://github.com/fbritoferreira/gta6). Its original data and tiles are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This app adapts their data and displays the required credit in the map. The underlying project notes that GTA names, logos, and Rockstar game artwork are not covered by that dataset license; this app does not include Rockstar logos or game screenshots.

This is an unofficial fan project and is not affiliated with or endorsed by Rockstar Games or Take-Two Interactive. Community locations can be incomplete or approximate.
