<p align="center">
  <img src="https://raw.githubusercontent.com/lacodda/lyrid/main/assets/banner.svg" alt="lyrid — a music universe" width="720">
</p>

> A music universe: a canonical sky of artists and genres you explore through real listening.

<p align="center">
  <a href="https://github.com/lacodda/lyrid/releases/latest"><img src="https://img.shields.io/github/v/release/lacodda/lyrid?style=flat-square" alt="Release"></a>
  <a href="https://github.com/lacodda/lyrid/actions"><img src="https://img.shields.io/github/actions/workflow/status/lacodda/lyrid/ci.yml?style=flat-square" alt="CI"></a>
  <a href="https://github.com/lacodda/lyrid/blob/main/LICENSE"><img src="https://img.shields.io/github/license/lacodda/lyrid?style=flat-square" alt="License"></a>
</p>

**lyrid** turns the music world into a night sky. Every artist is a star, every genre a nebula, similarity forms the routes between them — one canonical map for everyone, with a personal fog of war over it. You light up your own sky by actually listening: previews are scans, full listens are landings, and your scrobbles fuel the journey.

Named after the Lyrids — the meteor shower radiating from Lyra, the lyre of Orpheus: music falling from the sky as stars.

## Two modes

- **Exploration** — fog of war, a starship with fuel, light as currency, quests and hidden treasures. Chosen once, played for years.
- **Creative** — the whole sky open from the first minute: a daily instrument for studying music.

The choice is made once, right after creating an account, and kept. Exploration begins with an expedition: name an artist you love, set out from their star, and chart the sector around it.

## Built on open data

The universe is assembled locally from open dumps and datasets — MusicBrainz, ListenBrainz, Discogs, Wikidata, Wikipedia, AcousticBrainz — with similarity and the sky layout computed by lyrid itself. Listening goes out to the services the canon already links to, and to the artist's own channel embedded in place — never through a streaming API on the critical path ([ADR 0011](https://github.com/lacodda/lyrid/blob/main/docs/adr/0011-listening-from-the-canon.md)); scrobbling connects via ListenBrainz.

## Status

Pre-alpha: 282,887 artists in WebGL2 with cards, the radio of a genre, a label or a place, dossiers and your listening history, in English and Russian, on a wide window or a phone held either way. Both modes work; exploration starts dark, begins with an expedition, hands you contracts every day, and gives you a ship that flies along the threads of similarity on the new stars you hear and is fitted out with the light your listening gathers; a telescope, probes and a radio from the dark say what lies further out. A new edition of the canon keeps every star where it was, so your map stays yours. Comparing two stars by how they sound comes next. What landed when: the [CHANGELOG](https://github.com/lacodda/lyrid/blob/main/CHANGELOG.md).

## Documentation

[lacodda.github.io/lyrid](https://lacodda.github.io/lyrid) — guides, reference, and the architecture decision records.

## License

MIT (c) [Kirill Lakhtachev](https://lacodda.com)
