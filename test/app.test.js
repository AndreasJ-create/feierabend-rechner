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
  const feld = async (f, keys) => { await p.click(`[data-f="${f}"]`); await tap(keys); };
  const ende = () => p.textContent('#ende');
  const txt = s => p.textContent(s);
  const fit = () => p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1);
  const neuStart = (extra) => p.evaluate((x) => {
    localStorage.clear();
    localStorage.setItem('feierabend-anleitung-aus', '1');
    if (x) localStorage.setItem('feierabend-v1', x);
  }, extra || null);

  // --- Anleitung ---
  await p.goto(base + '?datum=2026-12-03');
  ok(await p.isVisible('#ov'), 'Anleitung öffnet sich beim ersten Start');
  await p.screenshot({ path: path.join(root, 'test/anleitung.png') });
  await p.click('#ovok');
  await p.reload();
  ok(await p.isVisible('#ov'), 'Ohne Häkchen erscheint sie wieder');
  await p.check('#nie'); await p.click('#ovok'); await p.reload();
  ok(await p.isHidden('#ov'), 'Mit Häkchen bleibt sie weg');
  await p.click('#help');
  ok(await p.isVisible('#ov') && await p.isChecked('#nie'), '?-Knopf öffnet sie wieder');
  await p.click('#ovok');

  // --- 1 Woche: Beispiel aus der Anfrage ---
  ok(await p.isHidden('#note'), 'Kein Neuer-Zeitraum-Hinweis beim ersten Start');
  await feld('soll', ['1', '4', '3', '1']);
  await feld(0, ['2', '3']); await feld(1, ['4', '4', 'S']); await feld(2, ['1', ':', '1', '7']);
  ok(await ende() === '13:35', 'Beispiel ergibt 13:35 (ist ' + await ende() + ')');
  ok((await txt('#saldo')).includes('56 min im Plus'), 'Saldo +56 min');
  await p.screenshot({ path: path.join(root, 'test/screenshot.png') });
  ok(await fit(), '1 Woche passt ohne Scrollen');
  await p.reload();
  ok(await ende() === '13:35', 'Werte nach Neuladen noch da');

  // 6-Stunden-Tag (Soll 7:30): 14:31 - 1:30 - 0:30 Pause = 12:31, danach -34 min
  let v6 = await txt('#vert');
  ok(v6.includes('6-Std.-Tag ohne Pause: 12:31') && v6.includes('danach −34 min'), '6-Std.-Tag: 12:31, danach −34 min (ist ' + v6 + ')');
  // Viel Plus -> unter 6 Std. Arbeit -> Pause fällt automatisch weg: Saldo 56-23+100=133 -> 14:31-2:13-0:30 = 11:48
  await feld(0, ['1', ':', '4', '0']);
  ok(await ende() === '11:48', 'Unter 6 Std.: ohne Pause 11:48 (ist ' + await ende() + ')');
  ok((await txt('#vert')).includes('ohne Mittagspause'), 'Hinweis "ohne Mittagspause"');
  await feld(0, ['2', '3']);
  ok(await ende() === '13:35', 'Zurück auf +23: wieder 13:35');

  // Vorplanen: Fr -2:00 -> heute 2 h mehr ausgleichen: 14:31 + 1:04 = 15:35
  await feld(4, ['2', ':', '0', '0', 'S']);
  ok(await ende() === '15:35', 'Fr −2:00 vorgeplant ergibt 15:35 (ist ' + await ende() + ')');
  ok((await txt('#saldo')).includes('geplant −2:00 h'), 'Plan wird im Saldo genannt');

  // Ungültige Eingabe
  await feld(0, ['1', ':', '7', '5']);
  ok((await txt('#saldo')) === 'Eingabe prüfen', 'Ungültige Eingabe wird erkannt');
  await tap(['C', '2', '3']);

  // --- auf 2 Wochen umstellen (diese Woche = Woche 1) ---
  await p.click('#gear'); await p.click('#zr [data-v="2"]'); await p.click('#ww [data-v="1"]'); await p.click('#setok');
  ok((await p.$$('.col')).length === 2, '2 Wochen: zwei Spalten');
  ok(await ende() === '15:35', '2 Wochen: Werte übernommen, 15:35 (ist ' + await ende() + ')');
  const v = await txt('#vert');
  ok(v.includes('6 Tage') && v.includes('14:42'), 'Verteilt auf 6 Tage: heute 14:42 (ist ' + v + ')');
  await p.screenshot({ path: path.join(root, 'test/zwei-wochen.png') });
  ok(await fit(), '2 Wochen passen ohne Scrollen');

  // Nächster Montag = Woche 2: Daten bleiben, Fr-Plan zählt als erledigt
  await p.goto(base + '?datum=2026-12-07');
  ok(await p.isHidden('#note'), 'Woche 2: kein neuer Zeitraum');
  await feld('soll', ['1', '4', '0', '0']);
  // Saldo: 56 + Do 0 + Fr -120 = -64 -> 14:00 + 1:04 = 15:04
  ok(await ende() === '15:04', 'Woche 2 Mo: 15:04 (ist ' + await ende() + ')');
  ok((await txt('.ch.now')).startsWith('Woche 2'), 'Woche 2 ist markiert');

  // Freitag Woche 2 ist der letzte Tag
  await p.goto(base + '?datum=2026-12-11');
  ok((await txt('#lbl')).includes('2 Wochen gehen auf 0'), 'Letzter Tag der 2 Wochen erkannt');

  // Danach neuer Zeitraum
  await p.goto(base + '?datum=2026-12-14');
  ok(!(await p.isHidden('#note')), 'Neuer Zeitraum: Hinweis erscheint');
  ok((await txt('.ch.now')).startsWith('Woche 1'), 'Neuer Zeitraum beginnt mit Woche 1');
  await p.click('#undo');
  ok(await p.isHidden('#note'), 'Rückgängig schließt Hinweis');

  // --- 1 Woche, Freitag & Wochenende ---
  await neuStart();
  await p.goto(base + '?datum=2026-12-11');
  await feld('soll', ['1', '4', '0', '0']); await feld(0, ['1', '0']); await feld(1, ['1', '0', 'S']); await feld(3, ['5']);
  ok(await ende() === '13:55', 'Freitag: 14:00 − 5 min = 13:55 (ist ' + await ende() + ')');
  await p.goto(base + '?datum=2026-12-12');
  ok((await txt('#lbl')).startsWith('Zeitraum vorbei'), 'Wochenende am Ende erkannt');

  // Übernahme aus Version 1
  await neuStart(JSON.stringify({ woche: '2026-49', tage: ['23', '-44', '1:17', '', ''], soll: '1431' }));
  await p.goto(base + '?datum=2026-12-03');
  ok(await ende() === '13:35', 'Daten aus alter Version übernommen (ist ' + await ende() + ')');

  // Kollegin mit 7:00 Sollzeit: 6-Std.-Tag = 14:31 - 1:00 - 0:30 = 13:01, danach -4 min
  await neuStart();
  await p.goto(base + '?datum=2026-12-03');
  await p.click('#gear'); await p.click('#tg [data-v="420"]'); await p.click('#setok');
  await feld('soll', ['1', '4', '3', '1']);
  await feld(0, ['2', '3']); await feld(1, ['4', '4', 'S']); await feld(2, ['1', ':', '1', '7']);
  ok(await ende() === '13:35', '7:00 Soll: Feierabend 13:35 (ist ' + await ende() + ')');
  v6 = await txt('#vert');
  ok(v6.includes('6-Std.-Tag ohne Pause: 13:01') && v6.includes('danach −4 min'), '7:00 Soll: 6-Std.-Tag 13:01 (ist ' + v6 + ')');
  await p.reload();
  await p.click('#gear');
  ok(await p.getAttribute('#tg [data-v="420"]', 'aria-pressed') === 'true', 'Sollzeit 7:00 bleibt gespeichert');
  await p.click('#setok');

  ok(errs.length === 0, 'Keine Skriptfehler ' + errs.join(' | '));
  await b.close(); srv.close();
  console.log(fails ? `${fails} Fehler` : 'Alle Tests bestanden'); process.exit(fails ? 1 : 0);
})();
