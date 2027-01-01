# The Scanner's box codes: sources and licence

`lib/minifig-codes-seed.json` is a snapshot (made by `scripts/make-minifig-seed.ts`) of community data, not LEGO's:
LEGO publishes no table of the numbers on collectible minifigure boxes.

- **le0pard/lego-scanner** (https://github.com/le0pard/lego-scanner), `src/lib/data/*.json`: the figures, their
  seven-digit box codes with the factory letter, and the picture paths. Used under the MIT licence below. The licence
  covers "the Software and associated documentation files" and says nothing separate about the data; the codes are
  facts collected by fans (research report, section 9.2: a reasonable but not certain right to reuse, not legal advice).
  The pictures are not copied: the app shows them from le0pard's repository by address.
- **littleGex/minifig-scanner** (https://github.com/littleGex/minifig-scanner), `series.js`: the second source. It is
  only compared with le0pard's codes (a code both list for the same figure is marked as agreed by both); nothing of it
  is copied except that agreement and the set numbers of the series.

Codes the app adds by itself later (GET /api/minifig-codes/sources) are only those both sources list for the same
figure.

## le0pard/lego-scanner licence

```text
MIT License

Copyright (c) 2026 Oleksii Vasyliev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
