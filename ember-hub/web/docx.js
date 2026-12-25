// Ember Hub · the minutes as a Word file, written by hand (no dependency). Real styles, so that a heading is a heading:
// it can be restyled, and the outline shows the topics. Input: the model of export.js.
import { zip } from './zip.js';
import { tIn } from './i18n.js';

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PK = 'http://schemas.openxmlformats.org/package/2006';
// characters XML 1.0 does not allow are dropped: one of them makes Word refuse the whole file
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])/g, '').replace(/(^|[^\ud800-\udbff])[\udc00-\udfff]/g, '$1').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const run = (text, props = '') => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
const para = (style, runs) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${runs}</w:p>`;

function styles(zh) {
  const size = (n) => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`;
  const st = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" ${/^(?:Title|Heading|ListBullet|Footer)/.test(id) ? '' : 'w:customStyle="1" '}w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${extra}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  return `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/>${size(22)}<w:lang w:val="${zh ? 'en-US' : 'en-GB'}" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${st('Title', 'Title', '<w:keepNext/><w:spacing w:before="0" w:after="60" w:line="264" w:lineRule="auto"/>', `<w:b/><w:color w:val="2A201B"/>${size(40)}`, '<w:next w:val="Normal"/>')}
${st('Date', 'Minutes Date', '<w:spacing w:after="160"/>', `<w:color w:val="65564A"/>${size(21)}`)}
${st('NoticePublic', 'Notice Public', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="C9B99F"/></w:pBdr><w:spacing w:after="200"/>', `<w:color w:val="65564A"/>${size(19)}`)}
${st('NoticeRoom', 'Notice In Room', '<w:pBdr><w:top w:val="single" w:sz="8" w:space="6" w:color="A32C1F"/><w:left w:val="single" w:sz="8" w:space="6" w:color="A32C1F"/><w:bottom w:val="single" w:sz="8" w:space="6" w:color="A32C1F"/><w:right w:val="single" w:sz="8" w:space="6" w:color="A32C1F"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="FBE3DA"/><w:spacing w:before="60" w:after="240"/><w:ind w:left="140" w:right="140"/>', `<w:b/><w:color w:val="8B1A1A"/>${size(21)}`)}
${st('Heading1', 'heading 1', '<w:keepNext/><w:keepLines/><w:spacing w:before="320" w:after="100"/><w:outlineLvl w:val="0"/>', `<w:b/><w:color w:val="A63F14"/>${size(27)}`, '<w:next w:val="ListBullet"/>')}
${st('ListBullet', 'List Bullet', '<w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="90"/>', '')}
${st('Hidden', 'Sealed Points', '<w:spacing w:after="120"/><w:ind w:left="360"/>', `<w:color w:val="7A6A5C"/>${size(19)}`)}
${st('Footer', 'footer', '<w:tabs><w:tab w:val="right" w:pos="9026"/></w:tabs><w:spacing w:after="0"/>', `<w:color w:val="7A6A5C"/>${size(17)}`)}
</w:styles>`;
}
/** minutesDocx(model) → bytes of a .docx */
export function minutesDocx(m) {
  const zh = m.lang === 'zh', runs = (list) => list.map((r) => run(r.text, r.room ? '<w:shd w:val="clear" w:color="auto" w:fill="FDEEBF"/>' : r.sealed ? '<w:color w:val="7A6A5C"/>' : '')).join('');
  const body = [para('Title', run(m.title)), m.date && para('Date', run(m.date)), para(m.room ? 'NoticeRoom' : 'NoticePublic', run(m.notice)),
    ...m.topics.flatMap((g) => [para('Heading1', run(g.topic || '—')), ...g.items.map((i) => para('ListBullet', run(i.label + m.colon, '<w:b/>') + runs(i.runs))), g.hidden && para('Hidden', run(g.hidden))])].filter(Boolean).join('\n');
  const field = (code) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const part = (n, type) => `<Override PartName="/${n}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`;
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${PK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part('word/document.xml', 'document.main')}${part('word/styles.xml', 'styles')}${part('word/numbering.xml', 'numbering')}${part('word/footer1.xml', 'footer')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${OD}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${PK}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="${PK}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(m.title)}</dc:title><dc:creator>Ember Hub</dc:creator></cp:coreProperties>`],
    ['word/_rels/document.xml.rels', `${XML}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${OD}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${OD}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${OD}/footer" Target="footer1.xml"/></Relationships>`],
    ['word/styles.xml', styles(zh)],
    ['word/numbering.xml', `${XML}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:pStyle w:val="ListBullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="260"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:color w:val="A63F14"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`],
    ['word/footer1.xml', `${XML}<w:ftr ${W}>${para('Footer', `${run(tIn(m.lang, m.room ? 'tk.footRoom' : 'tk.footPublic'), m.room ? '<w:b/><w:color w:val="8B1A1A"/>' : '')}<w:r><w:tab/></w:r>${field('PAGE')}${run(' / ')}${field('NUMPAGES')}`)}</w:ftr>`],
    ['word/document.xml', `${XML}<w:document ${W}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1440" w:bottom="1200" w:left="1440" w:header="700" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ]);
}
