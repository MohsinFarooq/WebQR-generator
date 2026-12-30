# WebQR Generator

Turn a link or any text into a QR code, style it, and save it as PNG or SVG. The code is made in your browser, so nothing you type is sent anywhere.

- [GitHub Pages](https://mohsinfarooq.github.io/WebQR-generator/)
- [Netlify](https://webqrgenerator.netlify.app/)

## Features

- Links and any text, including accents and emoji
- Five dot shapes, four corner shapes and custom colours
- A warning, with a one-click fix, when the colours are too close to scan
- PNG and SVG from 300 to 2400 px, or copy to the clipboard

## Run it

There is no build step. Serve the folder with any static server:

```bash
python3 -m http.server 8000
```

## Files

| File | Job |
|---|---|
| `main.js` | Page logic: text, options, saving |
| `qr-shapes.js` | Encoding, shapes, PNG and SVG export |
| `qr-board.js` | The animated preview |
| `vendor/qrcode-generator.js` | QR encoder by Kazuhiko Arase (MIT) |

Typeface: Zen Kaku Gothic New (SIL Open Font License).
