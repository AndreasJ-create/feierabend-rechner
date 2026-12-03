// Ende-zu-Ende-Test: node test/app.test.js  (startet eigenen kleinen Webserver)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const srv = http.createServer((q, r) => {
  const f = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else r.end(d); });
}).listen(0);
const base = `http://localhost:${srv.address().port}/`;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FEHL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const tap = async keys => { for (const k of keys) await p.click(`[data-k="${k}"]`); };
  const ende = () => p.textContent('#ende');

  // Beispiel aus der Anfrage: Do, Soll 14:31, Mo +23, Di -44, Mi +1:17 -> 13:35
  await p.goto(base + '?datum=2026-12-03');
  ok(await p.isVisible('#ov'), 'Anleitung öffnet sich beim ersten Start');
  await p.screenshot({ path: path.join(root, 'test/anleitung.png') });
  await p.click('#ovok');
  ok(await p.isHidden('#ov'), 'Anleitung schließt mit "Los geht\'s"');
  await p.reload();
  ok(await p.isVisible('#ov'), 'Ohne Häkchen erscheint sie wieder');
  await p.check('#nie'); await p.click('#ovok');
  await p.reload();
  ok(await p.isHidden('#ov'), 'Mit Häkchen bleibt sie weg');
  await p.click('#help');
  ok(await p.isVisible('#ov') && await p.isChecked('#nie'), '?-Knopf öffnet sie wieder');
  await p.click('#ovok');
  await tap(['1','4','3','1','N','2','3','N','4','4','S','N','1',':','1','7']);
  ok(await ende() === '13:35', 'Beispiel ergibt 13:35 (ist ' + await ende() + ')');
  ok((await p.textContent('#saldo')).includes('56 min im Plus'), 'Saldo +56 min');
  await p.screenshot({ path: path.join(root, 'test/screenshot.png') });
  ok(await p.isHidden('#note'), 'Kein Neue-Woche-Hinweis beim ersten Start');
  ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'Passt ohne Scrollen auf den Bildschirm');

  // Speicher bleibt nach Neuladen erhalten
  await p.reload();
  ok(await ende() === '13:35', 'Werte nach Neuladen noch da');

  // Ins Minus: Mo-Wert auf -2:00 -> 14:31 + 2:00 - (-44+77) ... = 14:31 - (-120-44+77) = 15:58
  await p.click('[data-f="0"]'); await tap(['2',':','0','0','S']);
  ok(await ende() === '15:58', 'Minus-Saldo verschiebt nach hinten (ist ' + await ende() + ')');

  // Ungültige Minuten (1:75) -> Fehlerhinweis
  await p.click('[data-f="0"]'); await tap(['1',':','7','5']);
  ok((await p.textContent('#saldo')) === 'Eingabe prüfen', 'Ungültige Eingabe wird erkannt');
  await tap(['C']);

  // Nächste Woche: Werte geleert, Rückgängig holt sie zurück
  await p.goto(base + '?datum=2026-12-07');
  ok(!(await p.isHidden('#note')), 'Hinweis "Neue Woche" erscheint');
  await p.click('#undo');
  ok((await p.$$('[data-f]')).length === 1, 'Montag: nur Feld fürs reguläre Ende');

  // Freitag & Wochenende
  await ctx.clearCookies(); await p.evaluate(() => localStorage.clear());
  await p.goto(base + '?datum=2026-12-11');
  await p.click('#ovok');
  await tap(['1','4','0','0','N','1','0','N','1','0','S','N','N','5']);
  ok(await ende() === '13:55', 'Freitag: 14:00 - 5 min = 13:55 (ist ' + await ende() + ')');
  await p.goto(base + '?datum=2026-12-12');
  ok((await p.textContent('#lbl')).startsWith('Wochenende'), 'Wochenende wird erkannt');

  ok(errs.length === 0, 'Keine Skriptfehler ' + errs.join(' | '));
  await b.close(); srv.close();
  console.log(fails ? `${fails} Fehler` : 'Alle Tests bestanden'); process.exit(fails ? 1 : 0);
})();
