// Draws a bank statement PDF (optionally password-locked). A separate process because jest can't load pdfkit's ES modules.
const kit = require('pdfkit'), PDFDocument = kit.default ?? kit;
const { rows, head, password, account } = JSON.parse(process.argv[2]);
const d = new PDFDocument({ size: 'A4', ...(password ? { userPassword: password, ownerPassword: 'owner' } : {}) });
d.pipe(process.stdout);
d.fontSize(9).text(`Statement for account XXXXXX${account}`, 40, 40);
const put = (r, y) => {
  d.text(r[0], 40, y, { lineBreak: false }); d.text(r[1], 110, y, { lineBreak: false });
  [2, 3, 4].forEach((i) => d.text(r[i], [0, 0, 380, 460, 550][i] - d.widthOfString(r[i]), y, { lineBreak: false }));
};
put(head, 100); rows.forEach((r, i) => put(r, 120 + i * 18));
d.end();
