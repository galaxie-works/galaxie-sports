# Changelog

All notable changes to `@galaxie/widgets-native` are listed here. The package follows
[Semantic Versioning](https://semver.org/): while the version is `0.x`, a minor release (`0.2.0`) may change the public
API, and a patch release (`0.1.1`) only fixes bugs.

## 0.1.0 (unreleased)

First public release.

### Added

- `GalaxieScreen`: draws a Screen published in the Builder (`GET /v1/screens/{id}`) with the native widgets: columns side by
  side on TV and stacked on phones, tabs as focusable buttons, and `renderFallback` for blocks with no native version.
- `GalaxieNativeProvider`: Galaxie Sports API connection (your server's `baseUrl`, or the publishable key with
  `origin`), locale (`pt-BR`, `es`, `en`), theme and the `tv` preset (larger type, spacing and crests, and a focus ring
  for the remote control).
- Nine widgets, with the same texts, time zones, refresh rules and table zone colors as the web widgets:
  - `MatchCard` (scoreboard), `LiveList` (today's games) and `StandingsTable` (standings);
  - `WhereToWatch` (TV channels, streaming platforms and plans; `channelMap` and `onChannelPress` to tune a channel
    in your app; without `channelMap`, the channel ID and number from your confirmed channel list go in
    `operatorChannel`, `operatorChannelId` and `operatorChannelNumber`);
  - `HeadToHead`, `TeamSchedule` (with `onAddToCalendar`), `MatchStakes`, `AiContext` and `RelatedVideos` (with
    `onVideoPress`).
- `Focusable`, `Crest`, `StatusBadge`, `WidgetFrame` and `useFormatters` to build screens in the same style.
- D-pad and remote control navigation on Android TV, Fire TV (Vega OS) and Apple TV (`autoFocus` and focus order).
- Polling pauses while the app is in the background.

### Requirements

- `react` 19 or later and `react-native` 0.80 or later. On Fire TV with Vega OS, use the Vega SDK with React Native
  0.83.
- An active Galaxie Sports agreement. See [LICENSE.md](LICENSE.md).
