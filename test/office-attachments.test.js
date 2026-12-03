const assert = require('node:assert/strict');
const JSZip = require('jszip');
const {
  getOfficeAttachmentType,
  extractOfficeAttachmentBuffer,
  formatAttachmentLinks,
} = require('../index.js');

async function createDocxBuffer() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>紐西蘭詳細行程</w:t></w:r></w:p>
    <w:p><w:r><w:t>8 月 12 日前往皇后鎮</w:t></w:r></w:p>
  </w:body>
</w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function createXlsxBuffer() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="日曆版" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`);
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>日期</t></is></c><c r="B1" t="inlineStr"><is><t>地點</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>8/12</t></is></c><c r="B2" t="inlineStr"><is><t>皇后鎮</t></is></c></row>
  </sheetData>
</worksheet>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function run() {
  assert.equal(getOfficeAttachmentType({ name: 'NZ行程表_詳細版.docx' }), 'docx');
  assert.equal(getOfficeAttachmentType({ name: 'NZ行程表_日曆版.xlsx' }), 'xlsx');
  assert.equal(getOfficeAttachmentType({ name: '照片.png', contentType: 'image/png' }), null);

  const docxText = await extractOfficeAttachmentBuffer(await createDocxBuffer(), 'docx');
  assert.match(docxText, /紐西蘭詳細行程/);
  assert.match(docxText, /皇后鎮/);

  const xlsxText = await extractOfficeAttachmentBuffer(await createXlsxBuffer(), 'xlsx');
  assert.match(xlsxText, /【工作表：日曆版】/);
  assert.match(xlsxText, /日期 \| 地點/);
  assert.match(xlsxText, /8\/12 \| 皇后鎮/);

  assert.equal(
    formatAttachmentLinks([
      { name: '詳細版.docx', url: 'https://cdn.example/detail.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      { name: '照片.png', url: 'https://cdn.example/photo.png', contentType: 'image/png' },
    ]),
    '[詳細版.docx](https://cdn.example/detail.docx)\n![照片.png](https://cdn.example/photo.png)'
  );

  console.log('office attachment tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
