# Wenmoor

A single-player game for the phone browser, set on an original island, built on the
[Lost City](https://github.com/LostCityRS) 2004 engine and web client. The whole world runs in your
browser (a Web Worker), so it is hosted as a static site: https://hiveona.github.io/Server/

## Build and run

Needs Node 22, Java 17 and [Bun](https://bun.sh).

```sh
npm i
npm run build        # pack the game data
npm run build:web    # write the static site to dist/web/
npx serve dist/web   # play it locally
```

Where things live, commands and project rules: [CLAUDE.md](CLAUDE.md).
How the web build and phone HUD work: [web/README.md](web/README.md).

## License

MIT, see [LICENSE](LICENSE). Based on Lost City (MIT).
